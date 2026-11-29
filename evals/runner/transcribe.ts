import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLM_TASK_CATALOG } from '../../src/core/llm/catalog/llm-task.catalog';
import { LlmTaskSpec } from '../../src/core/llm/catalog/llm-task.types';
import { DEFAULT_TRANSCRIPTION_MODEL_ID } from '../../src/core/llm/config/llm.config';
import { GatewayTranscriptionDriver } from '../../src/core/llm/drivers/gateway-transcription.driver';
import { MockTranscriptionDriver } from '../../src/core/llm/drivers/mock-transcription.driver';
import { TranscriptionDriver, TranscriptionDriverResult } from '../../src/core/llm/drivers/transcription-driver';
import { LLM_TASKS, LlmCredentials } from '../../src/core/llm/llm.types';
import { LogService } from '../../src/core/observability/log.service';
import { EvalMode, gatewayKey, secretsLoaded } from './engine';
import { TranscriptionCase, transcriptionCaseSchema } from './transcribe-case.schemas';
import { missingKeywords, transcriptHits } from './transcript-match';

export const AUDIO_TASK: string = LLM_TASKS.audioTranscribe;

export const PUBLIC_PRICE_USD_PER_SECOND: number = 0.00002778;

const CASES_DIR: string = join(__dirname, '..', 'cases', AUDIO_TASK);
const OUT_DIR: string = join(__dirname, '..', 'out');
const OGG_CAPTURE: string = 'OggS';
const OGG_GRANULE_OFFSET: number = 6;
const OPUS_SAMPLE_RATE: number = 48_000;
const SECONDS_PER_MINUTE: number = 60;
const DEFAULT_USD_BRL: number = 5.5;
const SILENT_LOG: Pick<LogService, 'info' | 'warn' | 'error'> = {
    info: (): void => undefined,
    warn: (): void => undefined,
    error: (): void => undefined
};

export interface TranscriptionEngine {
    readonly mode: EvalMode;
    readonly driver: TranscriptionDriver;
    readonly credentials: LlmCredentials;
    readonly usdPerSecond: number;
    readonly usdBrl: number;
    readonly maxUsd: number;
}

export interface TranscriptionRow {
    readonly id: string;
    readonly locale: string;
    readonly hit: boolean;
    readonly missing: readonly string[];
    readonly text: string;
    readonly seconds: number;
    readonly costUsd: number;
    readonly latencyMs: number;
    readonly error: string | null;
}

export interface TranscriptionSummary {
    readonly task: string;
    readonly mode: EvalMode;
    readonly modelId: string;
    readonly cases: number;
    readonly hits: number;
    readonly hitRate: number;
    readonly threshold: number;
    readonly seconds: number;
    readonly costUsd: number;
    readonly costBrl: number;
    readonly brlPerMinute: number | null;
    readonly missingAudio: readonly string[];
    readonly stoppedByBudget: boolean;
}

export interface TranscriptionRun {
    readonly rows: readonly TranscriptionRow[];
    readonly summary: TranscriptionSummary;
}

export function transcriptionCases(): TranscriptionCase[] {
    return readdirSync(CASES_DIR)
        .filter((name: string): boolean => name.endsWith('.json'))
        .sort()
        .map((name: string): TranscriptionCase => transcriptionCaseSchema.parse(JSON.parse(readFileSync(join(CASES_DIR, name), 'utf8'))));
}

export function oggDurationSeconds(bytes: Uint8Array): number | null {
    const buffer: Buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const lastPage: number = buffer.lastIndexOf(OGG_CAPTURE);
    if (lastPage < 0 || lastPage + OGG_GRANULE_OFFSET + 8 > buffer.length) {
        return null;
    }
    const granule: bigint = buffer.readBigInt64LE(lastPage + OGG_GRANULE_OFFSET);
    return granule < 0n ? null : Number(granule) / OPUS_SAMPLE_RATE;
}

function priceFromTable(modelId: string): number | null {
    try {
        const table: unknown = JSON.parse(process.env['LLM_PRICE_TABLE'] ?? '{}');
        const entry: unknown = typeof table === 'object' && table !== null ? (table as Record<string, unknown>)[modelId] : undefined;
        const perSecond: unknown =
            typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>)['perSecond'] : undefined;
        return typeof perSecond === 'number' ? perSecond : null;
    } catch {
        return null;
    }
}

export function transcriptionEngineOf(mode: EvalMode, model: string | undefined, maxUsd: number): TranscriptionEngine | null {
    const usdBrl: number = Number(process.env['EVALS_USD_BRL'] ?? DEFAULT_USD_BRL);
    if (mode === 'claude-code') {
        return null;
    }
    if (mode === 'mock') {
        const credentials: LlmCredentials = { driver: 'gateway', apiKey: '', modelId: 'mock' };
        return { mode, driver: new MockTranscriptionDriver(), credentials, usdPerSecond: PUBLIC_PRICE_USD_PER_SECOND, usdBrl, maxUsd };
    }
    secretsLoaded();
    const modelId: string = model ?? process.env['LLM_TRANSCRIPTION_MODEL'] ?? DEFAULT_TRANSCRIPTION_MODEL_ID;
    return {
        mode,
        driver: new GatewayTranscriptionDriver(SILENT_LOG as LogService),
        credentials: { driver: 'gateway', apiKey: gatewayKey(), modelId },
        usdPerSecond: priceFromTable(modelId) ?? PUBLIC_PRICE_USD_PER_SECOND,
        usdBrl,
        maxUsd
    };
}

function audioOf(item: TranscriptionCase, mode: EvalMode): Uint8Array | null {
    const file: string = join(CASES_DIR, item.audio);
    if (existsSync(file)) {
        return new Uint8Array(readFileSync(file));
    }
    return mode === 'mock' ? new TextEncoder().encode(`mock:${item.id}`) : null;
}

function specOf(): LlmTaskSpec {
    const spec: LlmTaskSpec | undefined = LLM_TASK_CATALOG.find((candidate: LlmTaskSpec): boolean => candidate.task === AUDIO_TASK);
    if (spec === undefined) {
        throw new Error(`${AUDIO_TASK} is not in the task catalog`);
    }
    return spec;
}

type RowBase = Pick<TranscriptionRow, 'id' | 'locale' | 'seconds'>;

function answeredRow(
    engine: TranscriptionEngine,
    item: TranscriptionCase,
    base: RowBase,
    result: TranscriptionDriverResult
): TranscriptionRow {
    const seconds: number = result.durationSeconds ?? base.seconds;
    return {
        ...base,
        seconds,
        hit: transcriptHits(result.text, item.keywords, item.expectEmpty),
        missing: item.expectEmpty ? [] : missingKeywords(result.text, item.keywords),
        text: result.text,
        costUsd: result.providerCostUsd ?? seconds * engine.usdPerSecond,
        latencyMs: result.latencyMs,
        error: null
    };
}

function failedRow(item: TranscriptionCase, base: RowBase, error: unknown): TranscriptionRow {
    const message: string = error instanceof Error ? error.message : 'failed';
    return { ...base, hit: false, missing: item.keywords, text: '', costUsd: 0, latencyMs: 0, error: message };
}

async function transcribeCase(
    engine: TranscriptionEngine,
    item: TranscriptionCase,
    audio: Uint8Array,
    spec: LlmTaskSpec
): Promise<TranscriptionRow> {
    if (engine.driver instanceof MockTranscriptionDriver) {
        engine.driver.answerFor(audio, item.phrase);
    }
    const base: RowBase = { id: item.id, locale: item.locale, seconds: oggDurationSeconds(audio) ?? 0 };
    try {
        const result: TranscriptionDriverResult = await engine.driver.transcribe({
            credentials: engine.credentials,
            audio,
            mediaType: 'audio/ogg',
            spec
        });
        return answeredRow(engine, item, base, result);
    } catch (error: unknown) {
        return failedRow(item, base, error);
    }
}

interface Collected {
    readonly rows: TranscriptionRow[];
    readonly missingAudio: string[];
    stoppedByBudget: boolean;
}

async function collect(engine: TranscriptionEngine, items: readonly TranscriptionCase[], spec: LlmTaskSpec): Promise<Collected> {
    const collected: Collected = { rows: [], missingAudio: [], stoppedByBudget: false };
    for (const item of items) {
        if (!existsSync(join(CASES_DIR, item.audio))) {
            collected.missingAudio.push(item.audio);
        }
        const audio: Uint8Array | null = audioOf(item, engine.mode);
        if (audio === null) {
            continue;
        }
        if (sumOf(collected.rows, (row: TranscriptionRow): number => row.costUsd) >= engine.maxUsd) {
            collected.stoppedByBudget = true;
            break;
        }
        collected.rows.push(await transcribeCase(engine, item, audio, spec));
    }
    return collected;
}

function sumOf(rows: readonly TranscriptionRow[], pick: (row: TranscriptionRow) => number): number {
    return rows.reduce((sum: number, row: TranscriptionRow): number => sum + pick(row), 0);
}

function summaryOf(engine: TranscriptionEngine, cases: number, collected: Collected, spec: LlmTaskSpec): TranscriptionSummary {
    const hits: number = collected.rows.filter((row: TranscriptionRow): boolean => row.hit).length;
    const seconds: number = sumOf(collected.rows, (row: TranscriptionRow): number => row.seconds);
    const costUsd: number = sumOf(collected.rows, (row: TranscriptionRow): number => row.costUsd);
    const costBrl: number = costUsd * engine.usdBrl;
    return {
        task: AUDIO_TASK,
        mode: engine.mode,
        modelId: engine.credentials.modelId,
        cases,
        hits,
        hitRate: cases === 0 ? 0 : hits / cases,
        threshold: spec.evalThreshold,
        seconds,
        costUsd,
        costBrl,
        brlPerMinute: seconds > 0 ? (costBrl / seconds) * SECONDS_PER_MINUTE : null,
        missingAudio: collected.missingAudio,
        stoppedByBudget: collected.stoppedByBudget
    };
}

export async function runTranscription(engine: TranscriptionEngine): Promise<TranscriptionRun> {
    const spec: LlmTaskSpec = specOf();
    const items: TranscriptionCase[] = transcriptionCases();
    const collected: Collected = await collect(engine, items, spec);
    return { rows: collected.rows, summary: summaryOf(engine, items.length, collected, spec) };
}

export function transcriptionLines(run: TranscriptionRun): string[] {
    const rows: string[] = run.rows.map((row: TranscriptionRow): string => {
        const verdict: string = row.hit ? 'PASS' : 'FAIL';
        const why: string = row.error ?? (row.missing.length > 0 ? `missing ${row.missing.join(', ')}` : 'ok');
        return `${verdict} ${AUDIO_TASK}/${row.id} (${row.locale}, ${row.seconds.toFixed(1)} s): ${why} | "${row.text}"`;
    });
    const { summary } = run;
    const perMinute: string = summary.brlPerMinute === null ? 'n/a' : `R$ ${summary.brlPerMinute.toFixed(4)}`;
    const pending: string[] =
        summary.missingAudio.length === 0
            ? []
            : [`${AUDIO_TASK}: ${String(summary.missingAudio.length)} audio file(s) still to record: ${summary.missingAudio.join(', ')}`];
    return [
        ...rows,
        ...pending,
        `${AUDIO_TASK} [${summary.mode}, ${summary.modelId}]: ${String(summary.hits)}/${String(summary.cases)} hits (${(summary.hitRate * 100).toFixed(0)}%, threshold ${String(summary.threshold)}), ` +
            `${summary.seconds.toFixed(1)} s of audio, cost R$ ${summary.costBrl.toFixed(4)} (US$ ${summary.costUsd.toFixed(5)}), per minute ${perMinute}`
    ];
}

export function transcriptionProblems(summary: TranscriptionSummary): string[] {
    return [
        summary.mode === 'live' && summary.missingAudio.length > 0
            ? `${AUDIO_TASK}: audio files to record before the live run: ${summary.missingAudio.join(', ')}`
            : null,
        summary.stoppedByBudget ? `${AUDIO_TASK}: stopped by the cost budget` : null,
        summary.hitRate < summary.threshold
            ? `${AUDIO_TASK}: hit rate ${(summary.hitRate * 100).toFixed(0)}% below the threshold ${String(summary.threshold)}`
            : null
    ].filter((problem: string | null): problem is string => problem !== null);
}

export function writeTranscriptionReport(run: TranscriptionRun): string {
    mkdirSync(OUT_DIR, { recursive: true });
    const file: string = join(OUT_DIR, `${new Date().toISOString().replaceAll(':', '-')}-${AUDIO_TASK}.json`);
    writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
    return file;
}

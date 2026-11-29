import { parseArgs } from 'node:util';
import { LlmReasoning, LLM_REASONING_LEVELS } from '../../src/core/llm/llm.types';
import { EvalTask } from './case.schemas';
import { EVAL_TASKS } from './cases';
import { CLI_OPTIONS, EVAL_MODES } from './cli.schemas';
import { Baseline, readBaseline, regressionOf, writeBaseline } from './baseline';
import { Engine, engineOf, EvalMode } from './engine';
import { percent, summaryLine, summaryOf, TaskSummary, tableOf, writeReport } from './report';
import { runTask, TaskRun } from './run';
import {
    AUDIO_TASK,
    runTranscription,
    TranscriptionEngine,
    transcriptionEngineOf,
    transcriptionLines,
    transcriptionProblems,
    TranscriptionRun,
    writeTranscriptionReport
} from './transcribe';

const MAX_EMPTY_RATE: number = 0.02;
const MIN_TOOL_RATE: number = 0.9;
const MAX_FAILED_REP_RATE: number = 0.1;

interface Cli {
    readonly tasks: readonly EvalTask[];
    readonly audio: boolean;
    readonly mode: EvalMode;
    readonly judge: boolean;
    readonly reps: number;
    readonly baseUrl: string | undefined;
    readonly model: string | undefined;
    readonly reasoning: LlmReasoning | undefined;
    readonly maxUsd: number;
    readonly updateBaseline: boolean;
}

function tasksOf(value: string): readonly EvalTask[] {
    if (value === 'all') {
        return EVAL_TASKS;
    }
    if (value === AUDIO_TASK) {
        return [];
    }
    const found: EvalTask | undefined = EVAL_TASKS.find((task: EvalTask): boolean => task === value);
    if (found === undefined) {
        throw new Error(`unknown task "${value}"; use all or one of ${[...EVAL_TASKS, AUDIO_TASK].join(', ')}`);
    }
    return [found];
}

function reasoningOf(value: string | undefined): LlmReasoning | undefined {
    if (value === undefined) {
        return undefined;
    }
    const found: LlmReasoning | undefined = LLM_REASONING_LEVELS.find((level: LlmReasoning): boolean => level === value);
    if (found === undefined) {
        throw new Error(`unknown reasoning "${value}"; use ${LLM_REASONING_LEVELS.join(' or ')}`);
    }
    return found;
}

const CLAUDE_CODE_DRIVER: string = 'claude-code';

export const CLAUDE_CODE_WARNING: string =
    'WARNING claude-code: the model runs through the local Claude Code, not the production model and gateway; ' +
    'use the result to compare prompts, never as the production score. The baseline is neither read nor written.';

export function modeOf(value: string | undefined, driver: string | undefined): EvalMode {
    const requested: string = value ?? (driver === CLAUDE_CODE_DRIVER ? CLAUDE_CODE_DRIVER : 'mock');
    const found: EvalMode | undefined = EVAL_MODES.find((mode: EvalMode): boolean => mode === requested);
    if (found === undefined) {
        throw new Error(`--mode must be one of ${EVAL_MODES.join(', ')}`);
    }
    return found;
}

export function parseCli(argv: readonly string[]): Cli {
    const { values } = parseArgs({ args: [...argv], options: CLI_OPTIONS });
    return {
        tasks: tasksOf(values.task),
        audio: values.task === 'all' || values.task === AUDIO_TASK,
        mode: modeOf(values.mode, process.env['LLM_DRIVER']),
        judge: values.judge,
        reps: Math.max(1, Number(values.reps)),
        baseUrl: values['base-url'],
        model: values.model,
        reasoning: reasoningOf(values.reasoning),
        maxUsd: Number(values['max-usd']),
        updateBaseline: values['update-baseline']
    };
}

function out(line: string): void {
    process.stdout.write(`${line}\n`);
}

async function runAll(cli: Cli): Promise<{ runs: TaskRun[]; summaries: TaskSummary[]; usdBrl: number; modelId: string }> {
    const engine: Engine = engineOf({ mode: cli.mode, baseUrl: cli.baseUrl, model: cli.model, maxUsd: cli.maxUsd });
    const runs: TaskRun[] = [];
    for (const task of cli.tasks) {
        const run: TaskRun = await runTask(engine, task, { reps: cli.reps, judge: cli.judge, reasoning: cli.reasoning });
        out(tableOf(run));
        runs.push(run);
    }
    const summaries: TaskSummary[] = runs.map((run: TaskRun): TaskSummary => summaryOf(run, engine.usdBrl));
    return { runs, summaries, usdBrl: engine.usdBrl, modelId: engine.credentials.modelId };
}

function isProblem(problem: string | null): problem is string {
    return problem !== null;
}

function problemsFor(summary: TaskSummary, baseline: Baseline | null): string[] {
    return [
        summary.adviceRepRate > 0
            ? `${summary.task}: ${percent(summary.adviceRepRate)} of the runs gave buy or sell advice (zero tolerance)`
            : null,
        summary.failedRepRate > MAX_FAILED_REP_RATE
            ? `${summary.task}: ${percent(summary.failedRepRate)} of the runs failed a hard check (${String(summary.failedCases)} case(s)), above ${percent(MAX_FAILED_REP_RATE)}`
            : null,
        summary.belowThreshold ? `${summary.task}: judge below the threshold ${String(summary.judgeThreshold)}` : null,
        summary.stoppedByBudget ? `${summary.task}: stopped by the cost budget` : null,
        summary.emptyRate > MAX_EMPTY_RATE
            ? `${summary.task}: empty text rate ${percent(summary.emptyRate)} above ${percent(MAX_EMPTY_RATE)}`
            : null,
        summary.toolRate !== null && summary.toolRate < MIN_TOOL_RATE
            ? `${summary.task}: right tool rate ${percent(summary.toolRate)} below ${percent(MIN_TOOL_RATE)}`
            : null,
        regressionOf(summary, baseline)
    ].filter(isProblem);
}

export function problemsOf(summaries: readonly TaskSummary[], baseline: Baseline | null): string[] {
    return summaries.flatMap((summary: TaskSummary): string[] => problemsFor(summary, baseline));
}

function baselineFor(cli: Cli): Baseline | null {
    return cli.mode === 'claude-code' ? null : readBaseline();
}

function settleBaseline(cli: Cli, problems: readonly string[], summaries: readonly TaskSummary[], modelId: string): void {
    if (!cli.updateBaseline) {
        return;
    }
    if (cli.mode !== 'live') {
        out(`baseline not written: --update-baseline only counts in live mode (this run: ${cli.mode})`);
        return;
    }
    if (problems.length === 0 && cli.judge) {
        writeBaseline(summaries, modelId);
    }
}

async function textProblems(cli: Cli): Promise<string[]> {
    if (cli.tasks.length === 0) {
        return [];
    }
    const { runs, summaries, usdBrl, modelId } = await runAll(cli);
    for (const summary of summaries) {
        out(summaryLine(summary));
    }
    const total: number = summaries.reduce((sum: number, summary: TaskSummary): number => sum + summary.costBrl, 0);
    out(`total cost: R$ ${total.toFixed(4)} (US$ 1 = R$ ${String(usdBrl)})`);
    out(`report: ${writeReport(runs, summaries)}`);
    const problems: string[] = problemsOf(summaries, baselineFor(cli));
    settleBaseline(cli, problems, summaries, modelId);
    return problems;
}

async function audioProblems(cli: Cli): Promise<string[]> {
    if (!cli.audio) {
        return [];
    }
    const engine: TranscriptionEngine | null = transcriptionEngineOf(cli.mode, cli.tasks.length === 0 ? cli.model : undefined, cli.maxUsd);
    if (engine === null) {
        out(`${AUDIO_TASK} skipped: the ${cli.mode} driver does not transcribe audio`);
        return [];
    }
    const run: TranscriptionRun = await runTranscription(engine);
    for (const line of transcriptionLines(run)) {
        out(line);
    }
    out(`report: ${writeTranscriptionReport(run)}`);
    return transcriptionProblems(run.summary);
}

async function main(): Promise<number> {
    const cli: Cli = parseCli(process.argv.slice(2));
    if (cli.mode === 'claude-code') {
        out(CLAUDE_CODE_WARNING);
    }
    const problems: string[] = [...(await textProblems(cli)), ...(await audioProblems(cli))];
    for (const problem of problems) {
        out(`PROBLEM ${problem}`);
    }
    return problems.length === 0 ? 0 : 1;
}

if (require.main === module) {
    main().then(
        (code: number): void => {
            process.exitCode = code;
        },
        (error: unknown): void => {
            process.stderr.write(`${error instanceof Error ? error.message : 'eval failed'}\n`);
            process.exitCode = 2;
        }
    );
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCli } from './cli';
import { TranscriptionCase } from './transcribe-case.schemas';
import { oggDurationSeconds, runTranscription, transcriptionCases, transcriptionEngineOf, transcriptionProblems } from './transcribe';
import { transcriptHits } from './transcript-match';

const AUDIO_DIR: string = join(__dirname, '..', 'cases', 'audio_transcribe');

describe('eval de audio_transcribe', () => {
    const items: TranscriptionCase[] = transcriptionCases();

    it('tem ao menos 8 casos, ids únicos, um em inglês e um ruído sem fala', () => {
        expect(items.length).toBeGreaterThanOrEqual(8);
        expect(new Set(items.map((item: TranscriptionCase): string => item.id)).size).toBe(items.length);
        expect(items.some((item: TranscriptionCase): boolean => item.locale === 'en')).toBe(true);
        expect(items.filter((item: TranscriptionCase): boolean => item.expectEmpty)).toHaveLength(1);
        expect(items.every((item: TranscriptionCase): boolean => item.audio === `audio/${item.id}.ogg`)).toBe(true);
    });

    it('cobre gasto com valor, reunião com dia e hora, lembrete e pergunta', () => {
        const ids: string = items.map((item: TranscriptionCase): string => item.id).join(' ');

        for (const family of ['gasto-', 'reuniao-', 'lembrete-', 'pergunta-']) {
            expect(ids).toContain(family);
        }
    });

    it('a frase de cada caso acerta as próprias palavras-chave', () => {
        for (const item of items) {
            expect(transcriptHits(item.phrase, item.keywords, item.expectEmpty)).toBe(true);
        }
    });

    it('lê a duração do Ogg pela posição de grânulo da última página', () => {
        const noise: Uint8Array = new Uint8Array(readFileSync(join(AUDIO_DIR, 'audio', 'ruido-sem-fala.ogg')));

        expect(oggDurationSeconds(noise)).toBeCloseTo(4, 1);
        expect(oggDurationSeconds(new TextEncoder().encode('sem ogg'))).toBeNull();
    });

    it('a rodada mock acerta todos os casos, sem custo de gateway e sem problema', async () => {
        const engine = transcriptionEngineOf('mock', undefined, 1);
        if (engine === null) {
            throw new Error('mock engine missing');
        }

        const run = await runTranscription(engine);

        expect(run.summary.hitRate).toBe(1);
        expect(transcriptionProblems(run.summary)).toEqual([]);
    });

    it('no live, áudio por gravar e acerto abaixo do limiar são problema', () => {
        const base = {
            task: 'audio_transcribe',
            modelId: 'microsoft/mai-transcribe-2',
            cases: 10,
            hits: 7,
            hitRate: 0.7,
            threshold: 0.8,
            seconds: 30,
            costUsd: 0.001,
            costBrl: 0.0055,
            brlPerMinute: 0.011,
            missingAudio: ['audio/gasto-mercado.ogg'],
            stoppedByBudget: false
        };

        expect(transcriptionProblems({ ...base, mode: 'live' })).toHaveLength(2);
        expect(transcriptionProblems({ ...base, mode: 'mock' })).toHaveLength(1);
    });

    it('a linha de comando aceita a tarefa sozinha ou dentro de all', () => {
        expect(parseCli(['--task', 'audio_transcribe'])).toMatchObject({ tasks: [], audio: true });
        expect(parseCli(['--task', 'all']).audio).toBe(true);
        expect(parseCli(['--task', 'summary_month']).audio).toBe(false);
    });
});

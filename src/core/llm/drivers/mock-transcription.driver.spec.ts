import { describe, expect, it } from 'vitest';
import { LLM_TASK_CATALOG } from '../catalog/llm-task.catalog';
import { LlmTaskSpec } from '../catalog/llm-task.types';
import { MockTranscriptionDriver } from './mock-transcription.driver';
import { TranscriptionDriverCall } from './transcription-driver';

const SPEC: LlmTaskSpec = LLM_TASK_CATALOG.find((spec: LlmTaskSpec): boolean => spec.task === 'audio_transcribe') as LlmTaskSpec;

function call(audio: Uint8Array): TranscriptionDriverCall {
    return { credentials: { driver: 'gateway', apiKey: '', modelId: 'mock' }, audio, mediaType: 'audio/ogg', spec: SPEC };
}

describe('MockTranscriptionDriver', () => {
    it('devolve o texto configurado para aqueles bytes, depois a fila, e por fim texto vazio', async () => {
        const driver: MockTranscriptionDriver = new MockTranscriptionDriver();
        const known: Uint8Array = new Uint8Array([1, 2, 3]);
        driver.answerFor(known, 'marca reunião com o contador sexta às 10');
        driver.enqueue('quanto gastei este mês?');

        expect((await driver.transcribe(call(new Uint8Array([9])))).text).toBe('quanto gastei este mês?');
        expect((await driver.transcribe(call(known))).text).toBe('marca reunião com o contador sexta às 10');
        expect((await driver.transcribe(call(known))).text).toBe('marca reunião com o contador sexta às 10');
        expect(await driver.transcribe(call(new Uint8Array([9])))).toMatchObject({
            text: '',
            durationSeconds: null,
            providerCostUsd: null
        });
    });

    it('uma falha enfileirada sobe uma vez', async () => {
        const driver: MockTranscriptionDriver = new MockTranscriptionDriver();
        driver.enqueueFailure(new Error('provider down'));

        await expect(driver.transcribe(call(new Uint8Array([1])))).rejects.toThrow('provider down');
        expect((await driver.transcribe(call(new Uint8Array([1])))).text).toBe('');
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGateway, transcribe } from 'ai';
import { GATEWAY_REFUSALS } from '../../../../test/support/gateway-refusals';
import { LogService } from '../../observability/log.service';
import { LLM_TASK_CATALOG } from '../catalog/llm-task.catalog';
import { LlmTaskSpec } from '../catalog/llm-task.types';
import { LlmProviderUnavailableError } from '../llm.errors';
import { GatewayTranscriptionDriver } from './gateway-transcription.driver';
import { TranscriptionDriverCall } from './transcription-driver';

const { transcriptionModel } = vi.hoisted(() => ({ transcriptionModel: vi.fn((modelId: string) => ({ modelId })) }));

vi.mock('ai', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
    ...(await importOriginal()),
    transcribe: vi.fn(),
    createGateway: vi.fn(() => ({ transcriptionModel }))
}));

const transcribeMock = vi.mocked(transcribe);
const AUDIO: Uint8Array = new Uint8Array([79, 103, 103, 83, 1, 2, 3]);
const SPEC: LlmTaskSpec = LLM_TASK_CATALOG.find((spec: LlmTaskSpec): boolean => spec.task === 'audio_transcribe') as LlmTaskSpec;

function call(): TranscriptionDriverCall {
    return {
        credentials: { driver: 'gateway', apiKey: 'secret-key', modelId: 'microsoft/mai-transcribe-2' },
        audio: AUDIO,
        mediaType: 'audio/ogg',
        spec: SPEC
    };
}

function answer(extra: Record<string, unknown> = {}): never {
    return {
        text: ' gastei oitenta reais no mercado ',
        durationInSeconds: 3.2,
        responses: [{ modelId: 'microsoft/mai-transcribe-2' }],
        providerMetadata: { gateway: { cost: '0.0000889' } },
        ...extra
    } as never;
}

function failure(statusCode: number): Error {
    return Object.assign(new Error('http'), { statusCode, name: 'AI_APICallError' });
}

describe('GatewayTranscriptionDriver', () => {
    const logService = { warn: vi.fn(), error: vi.fn() };
    let driver: GatewayTranscriptionDriver;

    beforeEach(() => {
        vi.useFakeTimers();
        transcribeMock.mockReset();
        logService.warn.mockReset();
        logService.error.mockReset();
        driver = new GatewayTranscriptionDriver(logService as unknown as LogService);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('transcreve com privacidade, sem fixar fornecedor nem repetir no SDK, e devolve texto, duração e custo', async () => {
        transcribeMock.mockResolvedValueOnce(answer());

        const result = await driver.transcribe(call());

        expect(createGateway).toHaveBeenCalledWith({ apiKey: 'secret-key', fetch: expect.any(Function) });
        expect(transcriptionModel).toHaveBeenCalledWith('microsoft/mai-transcribe-2');
        const options = transcribeMock.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
        expect(options['providerOptions']).toEqual({
            gateway: { zeroDataRetention: true, disallowPromptTraining: true }
        });
        expect(options['audio']).toBe(AUDIO);
        expect(options['maxRetries']).toBe(0);
        expect(result).toMatchObject({
            text: 'gastei oitenta reais no mercado',
            durationSeconds: 3.2,
            servedModelId: 'microsoft/mai-transcribe-2',
            providerCostUsd: 0.0000889,
            attempts: 1
        });
    });

    it('sem duração nem custo nos metadados devolve nulo nos dois', async () => {
        transcribeMock.mockResolvedValueOnce(answer({ durationInSeconds: undefined, providerMetadata: {}, responses: [] }));

        const result = await driver.transcribe(call());

        expect(result).toMatchObject({ durationSeconds: null, providerCostUsd: null, servedModelId: null });
    });

    it('repete em 429 e 5xx com recuo e para de repetir ao conseguir', async () => {
        transcribeMock.mockRejectedValueOnce(failure(429)).mockRejectedValueOnce(failure(503)).mockResolvedValueOnce(answer());

        const pending = driver.transcribe(call());
        await vi.advanceTimersByTimeAsync(500);
        await vi.advanceTimersByTimeAsync(1000);
        const result = await pending;

        expect(transcribeMock).toHaveBeenCalledTimes(3);
        expect(result.attempts).toBe(3);
        expect(logService.warn).toHaveBeenCalledTimes(2);
    });

    it('desiste depois de maxRetries com ai.provider_unavailable e loga sem a chave nem o áudio', async () => {
        transcribeMock.mockRejectedValue(failure(500));

        const pending = driver.transcribe(call());
        const assertion = expect(pending).rejects.toMatchObject({ code: 'ai.provider_unavailable', attempts: 3 });
        await vi.advanceTimersByTimeAsync(1500);
        await assertion;

        expect(logService.error).toHaveBeenCalledWith(
            expect.objectContaining({
                identifier: 'llm-gateway-transcription',
                meta: expect.objectContaining({ attempts: 3, status: 500 })
            })
        );
        expect(JSON.stringify([logService.warn.mock.calls, logService.error.mock.calls])).not.toContain('secret-key');
    });

    it.each(GATEWAY_REFUSALS)('não repete nem troca de provedor quando nenhum atende às exigências (caso %#)', async (body) => {
        transcribeMock.mockRejectedValue(body);

        await expect(driver.transcribe(call())).rejects.toMatchObject({
            code: 'ai.provider_unavailable',
            status: 503,
            meta: { reason: 'no_zdr_providers_available', attempts: 1 }
        });
        expect(transcribeMock).toHaveBeenCalledTimes(1);
    });

    it('registra a recusa 400 sem repetir nem expor a resposta do gateway', async () => {
        transcribeMock.mockRejectedValue({ statusCode: 400, message: 'private gateway response' });

        await expect(driver.transcribe(call())).rejects.toBeInstanceOf(LlmProviderUnavailableError);

        expect(transcribeMock).toHaveBeenCalledTimes(1);
        expect(logService.warn).toHaveBeenCalledWith(
            expect.objectContaining({ meta: expect.objectContaining({ status: 400, reason: 'request_rejected' }) })
        );
        expect(JSON.stringify([logService.warn.mock.calls, logService.error.mock.calls])).not.toContain('private gateway response');
    });
});

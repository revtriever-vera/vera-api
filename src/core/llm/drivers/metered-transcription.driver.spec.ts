import { describe, expect, it, vi } from 'vitest';
import { UsdRateHolder } from '../../usage/ports/usd-rate.holder';
import { CapReachedError } from '../../usage/usage.errors';
import { LlmConfig } from '../config/llm.config';
import { LlmProviderUnavailableError } from '../llm.errors';
import { LlmCredentials, LlmTranscriptionRequest } from '../llm.types';
import { LlmLedgerService } from '../services/llm-ledger.service';
import { LlmLogService } from '../services/llm-log.service';
import { LlmPricingService } from '../services/llm-pricing.service';
import { LlmTaskRegistryService } from '../services/llm-task-registry.service';
import { GatewayTranscriptionDriver } from './gateway-transcription.driver';
import { MeteredTranscriptionDriver } from './metered-transcription.driver';
import { MockTranscriptionDriver } from './mock-transcription.driver';
import { TranscriptionDriverResult } from './transcription-driver';

const MODEL: string = 'microsoft/mai-transcribe-2';
const GATEWAY: LlmCredentials = { driver: 'gateway', apiKey: 'k', modelId: 'vendor/chat' };
const SELF_HOSTED: LlmCredentials = { driver: 'openai_compatible', baseUrl: 'http://h/v1', apiKey: 'k', modelId: 'local' };
const AUDIO: Uint8Array = new Uint8Array([79, 103, 103, 83, 9, 9, 9]);
const REQUEST: LlmTranscriptionRequest = {
    feature: 'whatsapp',
    audio: AUDIO,
    mediaType: 'audio/ogg',
    durationSeconds: 15,
    referenceId: 'wamid-1'
};

const RESULT: TranscriptionDriverResult = {
    text: 'gastei oitenta reais no mercado',
    durationSeconds: 15,
    servedModelId: MODEL,
    providerCostUsd: null,
    attempts: 1,
    latencyMs: 40
};

function build(options: { mode?: 'live' | 'mock' | 'claude-code'; credentials?: LlmCredentials | null; priced?: boolean } = {}) {
    const config: Partial<LlmConfig> = {
        LLM_DRIVER: options.mode ?? 'live',
        LLM_TRANSCRIPTION_MODEL: MODEL,
        DEPLOYMENT_MODE: 'hosted',
        LLM_PRICE_TABLE: options.priced === false ? {} : { [MODEL]: { input: 0, output: 0, cacheRead: 0, perSecond: 0.00002778 } }
    };
    const rates = { current: vi.fn().mockResolvedValue({ rate: '5.5000', date: '2026-11-28', source: 'ptax' }) };
    const pricing: LlmPricingService = new LlmPricingService(
        config as LlmConfig,
        rates as unknown as UsdRateHolder,
        { unpricedModel: vi.fn() } as unknown as LlmLogService
    );
    const ledger = { assertRoom: vi.fn().mockResolvedValue(undefined), record: vi.fn().mockResolvedValue(undefined) };
    const credentials = { resolve: vi.fn().mockResolvedValue(options.credentials === undefined ? GATEWAY : options.credentials) };
    const gateway = { transcribe: vi.fn().mockResolvedValue(RESULT) };
    const mock: MockTranscriptionDriver = new MockTranscriptionDriver();
    const metered: MeteredTranscriptionDriver = new MeteredTranscriptionDriver(
        config as LlmConfig,
        new LlmTaskRegistryService(),
        credentials,
        pricing,
        ledger as unknown as LlmLedgerService,
        gateway as unknown as GatewayTranscriptionDriver,
        mock
    );
    return { metered, ledger, credentials, gateway, mock };
}

describe('MeteredTranscriptionDriver', () => {
    it('com o mock devolve o texto configurado para aquele áudio, sem credencial nem gateway', async () => {
        const { metered, mock, gateway, credentials } = build({ mode: 'mock' });
        mock.answerFor(AUDIO, 'quanto gastei este mês?');

        const response = await metered.transcribe(REQUEST);

        expect(response).toMatchObject({ text: 'quanto gastei este mês?', durationSeconds: 15 });
        expect(gateway.transcribe).not.toHaveBeenCalled();
        expect(credentials.resolve).not.toHaveBeenCalled();
    });

    it('um áudio sem fala volta com texto vazio, como resposta e não como erro', async () => {
        const { metered, ledger } = build({ mode: 'mock' });

        const response = await metered.transcribe(REQUEST);

        expect(response.text).toBe('');
        expect(ledger.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'answered', driver: 'mock' }));
    });

    it('15 s custam a duração vezes o preço por segundo, na cotação das outras chamadas, lançados com a feature pedida', async () => {
        const { metered, ledger } = build();

        const response = await metered.transcribe(REQUEST);

        expect(response.costMicros).toBe(2292);
        expect(ledger.assertRoom).toHaveBeenCalledWith('whatsapp', 'audio_transcribe', 2292);
        expect(ledger.record).toHaveBeenCalledWith(
            expect.objectContaining({
                task: 'audio_transcribe',
                feature: 'whatsapp',
                driver: 'gateway',
                modelId: MODEL,
                costMicros: 2292,
                gatewayCostMicros: null,
                audioMs: 15_000,
                outcome: 'answered',
                referenceId: 'wamid-1'
            })
        );
    });

    it('usa o modelo de transcrição da configuração, não o modelo de conversa da credencial', async () => {
        const { metered, gateway } = build();

        await metered.transcribe(REQUEST);

        expect(gateway.transcribe).toHaveBeenCalledWith(
            expect.objectContaining({
                credentials: expect.objectContaining({ apiKey: 'k', modelId: MODEL }),
                audio: AUDIO,
                mediaType: 'audio/ogg'
            })
        );
    });

    it('com o custo do gateway nos metadados, vale esse custo', async () => {
        const { metered, gateway, ledger } = build();
        gateway.transcribe.mockResolvedValueOnce({ ...RESULT, providerCostUsd: 0.001 });

        const response = await metered.transcribe(REQUEST);

        expect(response.costMicros).toBe(5500);
        expect(ledger.record).toHaveBeenCalledWith(expect.objectContaining({ costMicros: 5500, gatewayCostMicros: 5500 }));
    });

    it('sem duração de quem chama, a folga é conferida pela duração máxima e o custo pela duração do provedor', async () => {
        const { metered, ledger, gateway } = build();
        gateway.transcribe.mockResolvedValueOnce({ ...RESULT, durationSeconds: 30 });

        const response = await metered.transcribe({ feature: 'whatsapp', audio: AUDIO, mediaType: 'audio/ogg' });

        expect(ledger.assertRoom).toHaveBeenCalledWith('whatsapp', 'audio_transcribe', 18_335);
        expect(response).toMatchObject({ durationSeconds: 30, costMicros: 4584 });
    });

    it('sem folga na cota não chama o provedor, grava cap_reached e sobe o CapReachedError', async () => {
        const { metered, ledger, gateway } = build();
        ledger.assertRoom.mockRejectedValueOnce(new CapReachedError('whatsapp', null, null));

        await expect(metered.transcribe(REQUEST)).rejects.toBeInstanceOf(CapReachedError);

        expect(gateway.transcribe).not.toHaveBeenCalled();
        expect(ledger.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'cap_reached', costMicros: 0 }));
    });

    it('erro do provedor sobe tipado e fica como failed com custo zero', async () => {
        const { metered, ledger, gateway } = build();
        gateway.transcribe.mockRejectedValueOnce(new LlmProviderUnavailableError('unreachable', 3));

        await expect(metered.transcribe(REQUEST)).rejects.toMatchObject({ code: 'ai.provider_unavailable' });

        expect(ledger.record).toHaveBeenCalledTimes(1);
        expect(ledger.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed', costMicros: 0, attempts: 3 }));
    });

    it('com o driver compatível com OpenAI responde transcrição indisponível, sem conferir a cota nem chamar nada', async () => {
        const { metered, ledger, gateway } = build({ credentials: SELF_HOSTED });

        await expect(metered.transcribe(REQUEST)).rejects.toMatchObject({ code: 'ai.transcription_unavailable', status: 503 });

        expect(ledger.assertRoom).not.toHaveBeenCalled();
        expect(ledger.record).not.toHaveBeenCalled();
        expect(gateway.transcribe).not.toHaveBeenCalled();
    });

    it('na hospedada, o modelo de transcrição sem preço por segundo responde transcrição indisponível, sem conferir a cota nem chamar o provedor', async () => {
        const { metered, ledger, gateway } = build({ priced: false });

        await expect(metered.transcribe(REQUEST)).rejects.toMatchObject({
            code: 'ai.transcription_unavailable',
            status: 503,
            meta: { reason: 'unpriced' }
        });

        expect(ledger.assertRoom).not.toHaveBeenCalled();
        expect(ledger.record).not.toHaveBeenCalled();
        expect(gateway.transcribe).not.toHaveBeenCalled();
    });

    it('com o claude-code local responde transcrição indisponível', async () => {
        const { metered, credentials } = build({ mode: 'claude-code' });

        await expect(metered.transcribe(REQUEST)).rejects.toMatchObject({ code: 'ai.transcription_unavailable' });

        expect(credentials.resolve).not.toHaveBeenCalled();
    });

    it('sem credencial responde ai.provider_disabled', async () => {
        const { metered, gateway } = build({ credentials: null });

        await expect(metered.transcribe(REQUEST)).rejects.toMatchObject({ code: 'ai.provider_disabled' });

        expect(gateway.transcribe).not.toHaveBeenCalled();
    });

    it('o registro não leva os bytes nem o texto transcrito', async () => {
        const { metered, ledger } = build();

        await metered.transcribe(REQUEST);

        const recorded: string = JSON.stringify(ledger.record.mock.calls);
        expect(recorded).not.toContain('oitenta');
        expect(recorded).not.toContain('"audio"');
    });
    it('availability diz se a instalação transcreve, sem chamar o provedor nem a cota', async () => {
        expect(await build({ mode: 'mock' }).metered.availability()).toBe('available');
        expect(await build().metered.availability()).toBe('available');
        expect(await build({ credentials: SELF_HOSTED }).metered.availability()).toBe('unsupported');
        expect(await build({ mode: 'claude-code' }).metered.availability()).toBe('unsupported');
        expect(await build({ priced: false }).metered.availability()).toBe('unavailable');
        expect(await build({ credentials: null }).metered.availability()).toBe('unavailable');
        const { metered, ledger, gateway } = build();
        await metered.availability();
        expect(ledger.assertRoom).not.toHaveBeenCalled();
        expect(gateway.transcribe).not.toHaveBeenCalled();
    });

    it('availability deixa subir um erro inesperado das credenciais', async () => {
        const { metered, credentials } = build();
        credentials.resolve.mockRejectedValueOnce(new Error('db down'));

        await expect(metered.availability()).rejects.toThrow('db down');
    });
});

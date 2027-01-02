import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkGatewayPrivacy } from './check-gateway-privacy-core';

const gateway = vi.hoisted(() => ({ generateGatewayText: vi.fn(), transcribeGatewayAudio: vi.fn() }));
vi.mock('../src/core/llm/drivers/gateway-privacy', () => gateway);

const MODELS = { text: 'vendor/text', image: 'vendor/vision', audio: 'microsoft/mai-transcribe-2' };

async function run(apiKey: string | undefined) {
    const lines: string[] = [];
    const code = await checkGatewayPrivacy(MODELS, apiKey, (line) => {
        lines.push(line);
    });
    return { code, rows: lines.map((line): unknown => JSON.parse(line)) };
}

describe('checkGatewayPrivacy', () => {
    beforeEach(() => {
        gateway.generateGatewayText.mockReset().mockResolvedValue({ text: 'OK' });
        gateway.transcribeGatewayAudio.mockReset().mockResolvedValue({ text: 'private transcription' });
    });

    it('continua depois da recusa e preserva a falha mesmo com sucesso nas duas chamadas seguintes', async () => {
        gateway.generateGatewayText.mockRejectedValueOnce({ statusCode: 400, message: 'private provider response' });

        expect(await run('test')).toEqual({
            code: 1,
            rows: [
                { model: MODELS.text, result: 'text_failed', error: 'request_rejected' },
                { model: MODELS.image, result: 'image_ok', error: null },
                { model: MODELS.audio, result: 'audio_ok', error: null }
            ]
        });
        expect(gateway.generateGatewayText).toHaveBeenNthCalledWith(
            1,
            expect.anything(),
            expect.objectContaining({ maxOutputTokens: 2048 })
        );
        expect(gateway.transcribeGatewayAudio).toHaveBeenCalledOnce();
    });

    it('informa timeout só na chamada cujo prazo esgotou e segue com as demais', async () => {
        const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort());
        gateway.generateGatewayText.mockRejectedValueOnce(new Error('aborted'));
        try {
            expect(await run('test')).toEqual({
                code: 1,
                rows: [
                    { model: MODELS.text, result: 'text_failed', error: 'timeout' },
                    { model: MODELS.image, result: 'image_ok', error: null },
                    { model: MODELS.audio, result: 'audio_ok', error: null }
                ]
            });
        } finally {
            timeout.mockRestore();
        }
    });

    it('distingue resposta vazia, falha de rede e recusa de privacidade', async () => {
        gateway.generateGatewayText.mockResolvedValueOnce({ text: ' ' }).mockRejectedValueOnce({ message: 'fetch failed' });
        gateway.transcribeGatewayAudio.mockRejectedValueOnce({ statusCode: 400, code: 'no_zdr_providers_available' });

        expect(await run('test')).toEqual({
            code: 1,
            rows: [
                { model: MODELS.text, result: 'text_failed', error: 'empty_response' },
                { model: MODELS.image, result: 'image_failed', error: 'unreachable' },
                { model: MODELS.audio, result: 'audio_failed', error: 'no_zdr_providers_available' }
            ]
        });
    });

    it('informa a falta da chave para cada entrada sem chamar o gateway', async () => {
        const { code, rows } = await run(undefined);
        expect(code).toBe(1);
        expect(rows).toHaveLength(3);
        for (const row of rows) {
            expect(row).toMatchObject({ error: 'missing_key' });
        }
        expect(gateway.generateGatewayText).not.toHaveBeenCalled();
        expect(gateway.transcribeGatewayAudio).not.toHaveBeenCalled();
    });

    it('devolve zero quando os três modelos respondem', async () => {
        expect(await run('test')).toEqual({
            code: 0,
            rows: [
                { model: MODELS.text, result: 'text_ok', error: null },
                { model: MODELS.image, result: 'image_ok', error: null },
                { model: MODELS.audio, result: 'audio_ok', error: null }
            ]
        });
    });
});

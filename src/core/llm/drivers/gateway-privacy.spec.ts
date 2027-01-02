import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateText, transcribe } from 'ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GATEWAY_REFUSALS, ZDR_REFUSAL } from '../../../../test/support/gateway-refusals';
import { gatewayTextSettings, gatewayTranscriptionSettings, generateGatewayText, transcribeGatewayAudio } from './gateway-privacy';
import { fieldValueOf, ProviderCallError } from './provider-failures';

const CREDENTIALS = { apiKey: 'test', modelId: 'vendor/model' };
const AUDIO = new Uint8Array([79, 103, 103, 83, 1, 2, 3]);
const REFUSAL = 'no_zdr_providers_available';
const INVALID_POLICIES: (Record<string, boolean> | undefined)[] = [
    undefined,
    { zeroDataRetention: true },
    { disallowPromptTraining: true },
    { disallowPromptTraining: true, zeroDataRetention: false },
    { disallowPromptTraining: false, zeroDataRetention: true }
];

function refusedGateway(body: (typeof GATEWAY_REFUSALS)[number] = ZDR_REFUSAL) {
    const requests: unknown[] = [];
    vi.stubGlobal('fetch', (_input: unknown, init: RequestInit) => {
        requests.push(typeof init.body === 'string' ? JSON.parse(init.body) : null);
        return Promise.resolve(Response.json(body, { status: body.statusCode }));
    });
    return requests;
}

function sourcesOf(directory: string): string[] {
    return readdirSync(directory, { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.[cm]?[jt]s$/.test(file) && !file.endsWith('.spec.ts'))
        .map((file) => join(directory, file));
}

describe('gateway privacy', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('a aplicação e as avaliações só criam o gateway pela mesma política', () => {
        const sources = ['src', 'evals', 'scripts'].flatMap(sourcesOf);
        const drivers = join('src', 'core', 'llm', 'drivers');
        const imports: string[] = [];
        const direct: string[] = [];
        for (const path of sources) {
            const source = readFileSync(path, 'utf8');
            if (/(?:from\s*|(?:import|require)\s*\(\s*)['"](?:ai|@ai-sdk\/gateway)['"]/.test(source)) {
                imports.push(path);
            }
            if (/\bcreateGateway\b|['"]@ai-sdk\/gateway['"]|import\s*\{[^}]*\bgateway\b[^}]*\}\s*from\s*['"]ai['"]/.test(source)) {
                direct.push(path);
            }
        }
        expect(imports.sort()).toEqual(
            ['ai-sdk-llm.driver.ts', 'ai-sdk-messages.ts', 'gateway-privacy.ts'].map((file) => join(drivers, file))
        );
        expect(direct).toEqual([join(drivers, 'gateway-privacy.ts')]);
    });

    it('recusa credenciais do modelo próprio antes de abrir o gateway', () => {
        const own = { ...CREDENTIALS, driver: 'openai_compatible' } as const;
        expect(() => gatewayTextSettings(own)).toThrow('Self-hosted');
        expect(() => gatewayTranscriptionSettings(own)).toThrow('Self-hosted');
    });

    it.each(GATEWAY_REFUSALS)('o SDK mantém as duas exigências sem repetir texto, imagem ou áudio (caso %#)', async (refusal) => {
        const requests = refusedGateway(refusal);
        const calls = [
            generateGatewayText(CREDENTIALS, { messages: [{ role: 'user', content: 'ping' }], maxOutputTokens: 1 }),
            generateGatewayText(CREDENTIALS, {
                maxOutputTokens: 1,
                messages: [{ role: 'user', content: [{ type: 'image', image: new Uint8Array([1]), mediaType: 'image/png' }] }]
            }),
            transcribeGatewayAudio({ ...CREDENTIALS, modelId: 'microsoft/mai-transcribe-2' }, AUDIO, AbortSignal.timeout(1000))
        ];

        const results = await Promise.allSettled(calls);

        expect(requests).toHaveLength(3);
        const privacy = { zeroDataRetention: true, disallowPromptTraining: true };
        const pinned = { ...privacy, only: ['vendor'] };
        const audio = requests.filter((body) => fieldValueOf(body, ['audio']) !== undefined);
        expect(audio).toHaveLength(1);
        for (const body of requests) {
            expect(fieldValueOf(body, ['providerOptions', 'gateway'])).toStrictEqual(body === audio[0] ? privacy : pinned);
        }
        for (const result of results) {
            expect(result.status).toBe('rejected');
            if (result.status === 'rejected') {
                expect(result.reason).toBeInstanceOf(ProviderCallError);
                expect(result.reason).toMatchObject({ retryable: false, logReason: REFUSAL });
            }
        }
    });

    it.each(INVALID_POLICIES)('sem as duas exigências a trava impede o envio de texto e áudio (caso %#)', async (policy) => {
        const requests = refusedGateway();
        const textOptions = policy === undefined ? undefined : { gateway: { ...policy, only: ['vendor'] } };
        const audioOptions = policy === undefined ? undefined : { gateway: policy };
        await expect(generateText({ ...gatewayTextSettings(CREDENTIALS), providerOptions: textOptions, prompt: 'ping' })).rejects.toThrow();
        await expect(
            transcribe({ ...gatewayTranscriptionSettings(CREDENTIALS), providerOptions: audioOptions, audio: AUDIO })
        ).rejects.toThrow();
        expect(requests).toHaveLength(0);
    });

    it('bloqueia uma rota extra no texto e a inclusão de um filtro de fornecedor no áudio', async () => {
        const requests = refusedGateway();
        const settings = gatewayTextSettings(CREDENTIALS);
        settings.providerOptions.gateway.only = ['vendor', 'another'];
        await expect(generateText({ ...settings, prompt: 'ping' })).rejects.toThrow();
        const audio = gatewayTranscriptionSettings(CREDENTIALS);
        audio.providerOptions.gateway.only = ['vendor'];
        await expect(transcribe({ ...audio, audio: AUDIO })).rejects.toThrow();
        expect(requests).toHaveLength(0);
    });
});

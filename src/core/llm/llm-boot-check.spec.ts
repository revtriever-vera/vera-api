import { describe, expect, it, vi } from 'vitest';
import { LlmBootCheck } from './llm-boot-check';
import { LlmConfig } from './config/llm.config';
import { NoopLlmUsageAdapter } from './ports/noop-llm-usage.adapter';
import { LlmLogService } from './services/llm-log.service';

interface LogsMock {
    readonly transcriptionUnpriced: ReturnType<typeof vi.fn>;
}

function logsMock(): LogsMock {
    return { transcriptionUnpriced: vi.fn() };
}

function logs(mock: LogsMock = logsMock()): LlmLogService {
    return mock as unknown as LlmLogService;
}

function check(env: 'local' | 'dev' | 'prod', mode: 'hosted' | 'self_hosted', port: NoopLlmUsageAdapter | null): LlmBootCheck {
    return new LlmBootCheck(
        { DEPLOY_ENV: env, DEPLOYMENT_MODE: mode, AI_GATEWAY_API_KEY: '', LLM_PRICE_TABLE: {} } as LlmConfig,
        logs(),
        port
    );
}

describe('LlmBootCheck', () => {
    it('prod hospedado sem a porta de cota falha o boot', () => {
        expect(() => {
            check('prod', 'hosted', null).onModuleInit();
        }).toThrow('LlmUsagePort ausente');
    });

    it('prod hospedado com a porta sobe, e os outros cenários sobem sem ela', () => {
        expect(() => {
            check('prod', 'hosted', new NoopLlmUsageAdapter()).onModuleInit();
        }).not.toThrow();
        expect(() => {
            check('dev', 'hosted', null).onModuleInit();
        }).not.toThrow();
        expect(() => {
            check('prod', 'self_hosted', null).onModuleInit();
        }).not.toThrow();
    });

    it('hospedada com chave e modelo de visão sem preço falha o boot; com preço ou sem modelo de visão sobe', () => {
        const base = { DEPLOY_ENV: 'dev', DEPLOYMENT_MODE: 'hosted', AI_GATEWAY_API_KEY: 'k' } as const;
        const priced = { 'vendor/visao': { input: 1, output: 2, cacheRead: 0 } };

        expect(() => {
            new LlmBootCheck(
                { ...base, LLM_VISION_MODEL: 'vendor/visao', LLM_PRICE_TABLE: {} } as unknown as LlmConfig,
                logs(),
                null
            ).onModuleInit();
        }).toThrow('modelo de visão vendor/visao');
        expect(() => {
            new LlmBootCheck(
                { ...base, LLM_VISION_MODEL: 'vendor/visao', LLM_PRICE_TABLE: priced } as unknown as LlmConfig,
                logs(),
                null
            ).onModuleInit();
        }).not.toThrow();
        expect(() => {
            new LlmBootCheck({ ...base, LLM_PRICE_TABLE: {} } as unknown as LlmConfig, logs(), null).onModuleInit();
        }).not.toThrow();
    });

    it('hospedada com chave e modelo de transcrição sem preço por segundo sobe e avisa uma vez no log', () => {
        const base = {
            DEPLOY_ENV: 'prod',
            DEPLOYMENT_MODE: 'hosted',
            AI_GATEWAY_API_KEY: 'k',
            LLM_TRANSCRIPTION_MODEL: 'microsoft/mai-transcribe-2'
        };
        const unpriced: LogsMock = logsMock();
        const priced: LogsMock = logsMock();

        expect(() => {
            new LlmBootCheck(
                { ...base, LLM_PRICE_TABLE: {} } as unknown as LlmConfig,
                logs(unpriced),
                new NoopLlmUsageAdapter()
            ).onModuleInit();
        }).not.toThrow();
        new LlmBootCheck(
            {
                ...base,
                LLM_PRICE_TABLE: { 'microsoft/mai-transcribe-2': { input: 0, output: 0, cacheRead: 0, perSecond: 0.00002778 } }
            } as unknown as LlmConfig,
            logs(priced),
            new NoopLlmUsageAdapter()
        ).onModuleInit();

        expect(unpriced.transcriptionUnpriced).toHaveBeenCalledTimes(1);
        expect(unpriced.transcriptionUnpriced).toHaveBeenCalledWith('microsoft/mai-transcribe-2');
        expect(priced.transcriptionUnpriced).not.toHaveBeenCalled();
    });
});

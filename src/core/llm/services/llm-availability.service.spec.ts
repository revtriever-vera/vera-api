import { describe, expect, it, vi } from 'vitest';
import { LlmConfig } from '../config/llm.config';
import { LlmAvailabilityService } from './llm-availability.service';

function build(mode: 'live' | 'mock', resolved: unknown, deployment: 'self_hosted' | 'hosted' = 'hosted') {
    const credentials = { resolve: vi.fn().mockResolvedValue(resolved) };
    return {
        service: new LlmAvailabilityService({ LLM_DRIVER: mode, DEPLOYMENT_MODE: deployment } as LlmConfig, credentials),
        credentials
    };
}

describe('LlmAvailabilityService', () => {
    it('com credencial resolvida está habilitado', async () => {
        expect(await build('live', { driver: 'gateway' }).service.enabled()).toBe(true);
    });

    it('o aviso de arquivo distingue uma instalação própria sem consultar a chave', () => {
        const { service, credentials } = build('live', null, 'self_hosted');
        expect(service.selfHosted).toBe(true);
        expect(build('live', null).service.selfHosted).toBe(false);
        expect(credentials.resolve).not.toHaveBeenCalled();
    });

    it('sem credencial está desabilitado', async () => {
        expect(await build('live', null).service.enabled()).toBe(false);
    });

    it('com driver mock está habilitado sem consultar credencial', async () => {
        const { service, credentials } = build('mock', null);

        expect(await service.enabled()).toBe(true);
        expect(credentials.resolve).not.toHaveBeenCalled();
    });
});

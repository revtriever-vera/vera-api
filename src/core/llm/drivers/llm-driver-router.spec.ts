import { describe, expect, it } from 'vitest';
import { ClaudeCodeLlmDriver } from './claude-code-llm.driver';
import { GatewayLlmDriver } from './gateway-llm.driver';
import { LlmDriverRouter } from './llm-driver-router';
import { MockLlmDriver } from './mock-llm.driver';
import { OpenAiCompatibleLlmDriver } from './openai-compatible-llm.driver';

describe('LlmDriverRouter', () => {
    it('devolve o driver pelo nome', () => {
        const gateway = {} as GatewayLlmDriver;
        const openai = {} as OpenAiCompatibleLlmDriver;
        const mock = {} as MockLlmDriver;
        const claudeCode = {} as ClaudeCodeLlmDriver;
        const router: LlmDriverRouter = new LlmDriverRouter(gateway, openai, mock, claudeCode);

        expect(router.driverFor('gateway')).toBe(gateway);
        expect(router.driverFor('openai_compatible')).toBe(openai);
        expect(router.driverFor('mock')).toBe(mock);
        expect(router.driverFor('claude_code')).toBe(claudeCode);
    });
});

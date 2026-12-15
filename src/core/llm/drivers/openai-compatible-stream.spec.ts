import { afterEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { LogService } from '../../observability/log.service';
import { LLM_TASK_CATALOG } from '../catalog/llm-task.catalog';
import { LlmTaskSpec } from '../catalog/llm-task.types';
import { LLM_TASKS } from '../llm.types';
import { LlmDriverCall } from './llm-driver';
import { OpenAiCompatibleLlmDriver } from './openai-compatible-llm.driver';

const call: LlmDriverCall = {
    credentials: { driver: 'openai_compatible', baseUrl: 'https://example.com/v1', apiKey: 'test', modelId: 'local-model' },
    spec: { ...LLM_TASK_CATALOG.find((entry: LlmTaskSpec): boolean => entry.task === LLM_TASKS.askVeraAppStep)!, maxRetries: 0 },
    request: { task: LLM_TASKS.askVeraAppStep, system: 'sys', messages: [{ role: 'user', content: 'private prompt' }] },
    onText: vi.fn()
};

describe('OpenAiCompatibleLlmDriver em streaming', () => {
    const logService: Pick<LogService, 'warn' | 'error'> = { warn: vi.fn(), error: vi.fn() };
    const driver: OpenAiCompatibleLlmDriver = new OpenAiCompatibleLlmDriver(logService as LogService);

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('não imprime o erro bruto do provedor ao receber HTTP 400', async () => {
        const logged: MockInstance = vi.spyOn(console, 'error').mockImplementation((): void => undefined);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: { message: 'private response' } }, { status: 400 })));

        await expect(driver.generate(call)).rejects.toMatchObject({ code: 'ai.provider_unavailable' });

        expect(logService.warn).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.objectContaining({ status: 400 }) }));
        expect(logged).not.toHaveBeenCalled();
    });

    it('pede e contabiliza os tokens do último evento do stream', async () => {
        vi.stubGlobal('fetch', (_input: unknown, init: RequestInit): Promise<Response> => {
            const body: { stream_options?: { include_usage?: boolean } } = JSON.parse(typeof init.body === 'string' ? init.body : '{}');
            const events: unknown[] = [{ choices: [{ index: 0, delta: { content: 'Oi' }, finish_reason: 'stop' }] }];
            if (body.stream_options?.include_usage) {
                events.push({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } });
            }
            const stream: string = events.map((event: unknown): string => `data: ${JSON.stringify(event)}\n\n`).join('');
            return Promise.resolve(new Response(`${stream}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } }));
        });

        await expect(driver.generate(call)).resolves.toMatchObject({ text: 'Oi', usage: { inputTokens: 12, outputTokens: 4 } });
    });
});

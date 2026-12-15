import { describe, expect, it, vi } from 'vitest';
import { LlmTaskSpec } from '../catalog/llm-task.types';
import { LogService } from '../../observability/log.service';
import { LlmDriverRequest, LlmDriverResult } from './llm-driver';
import { ClaudeCodeCli } from './claude-code-cli';
import { ClaudeCodeLlmDriver } from './claude-code-llm.driver';
import { ClaudeCodeOutput, claudeCodeOutputSchema } from './claude-code-output.schemas';

type Run = (args: readonly string[], timeoutMs: number, onLine?: (line: string) => void) => Promise<ClaudeCodeOutput>;

const SPEC: LlmTaskSpec = {
    task: 'ask_vera_app_step',
    model: 'primary',
    maxOutputTokens: 800,
    maxCostMicros: 1,
    temperature: 0,
    reasoning: 'minimal',
    timeoutMs: 1,
    maxRetries: 0,
    evalThreshold: 0.8,
    promptVersion: 'v1'
};

const REQUEST: LlmDriverRequest = { task: 'ask_vera_app_step', system: 'Você é a Vera.', messages: [{ role: 'user', content: 'Oi' }] };

function outputOf(fields: Record<string, unknown>): ClaudeCodeOutput {
    return claudeCodeOutputSchema.parse({
        usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2, cache_creation_input_tokens: 3 },
        ...fields
    });
}

function build(run: Run): {
    driver: ClaudeCodeLlmDriver;
    run: ReturnType<typeof vi.fn>;
    logs: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };
} {
    const spy = vi.fn(run);
    const logs = { info: vi.fn(), warn: vi.fn() };
    const driver: ClaudeCodeLlmDriver = new ClaudeCodeLlmDriver(
        { LLM_CLAUDE_CODE_TIMEOUT_MS: 4_321 },
        { run: spy } as unknown as ClaudeCodeCli,
        logs as unknown as LogService
    );
    return { driver, run: spy, logs };
}

function generate(driver: ClaudeCodeLlmDriver, request: LlmDriverRequest): Promise<LlmDriverResult> {
    return driver.generate({ credentials: { driver: 'gateway', apiKey: '', modelId: 'sonnet' }, spec: SPEC, request });
}

function flagOf(args: readonly string[], flag: string): string | undefined {
    const index: number = args.indexOf(flag);
    return index < 0 ? undefined : args[index + 1];
}

async function callTool(args: readonly string[], name: string, input: unknown): Promise<void> {
    const config = JSON.parse(flagOf(args, '--mcp-config') ?? '{}') as { mcpServers: Record<string, { url: string }> };
    const url: string = config.mcpServers['vera']?.url ?? '';
    await fetch(url, {
        method: 'POST',
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: input, _meta: { 'claudecode/toolUseId': 'toolu_9' } }
        })
    });
}

describe('ClaudeCodeLlmDriver', () => {
    it('gera texto com o modelo da credencial, o system do pedido, sem ferramentas do claude code e sem gravar sessão', async () => {
        const { driver, run } = build(() =>
            Promise.resolve(outputOf({ result: ' Olá. ', stop_reason: 'end_turn', modelUsage: { 'claude-sonnet-x': {} } }))
        );

        const result: LlmDriverResult = await generate(driver, REQUEST);

        const args: readonly string[] = run.mock.calls[0]?.[0] as readonly string[];
        expect(run.mock.calls[0]?.[1]).toBe(4_321);
        expect(flagOf(args, '--model')).toBe('sonnet');
        expect(flagOf(args, '--system-prompt')).toBe('Você é a Vera.');
        expect(flagOf(args, '--tools')).toBe('');
        expect(flagOf(args, '--setting-sources')).toBe('');
        expect(args).toContain('--no-session-persistence');
        expect(args).toContain('--strict-mcp-config');
        expect(args.at(-1)).toBe('Oi');
        expect(result).toEqual({
            text: 'Olá.',
            toolUses: [],
            stopReason: 'end',
            usage: { inputTokens: 13, outputTokens: 4, cacheReadTokens: 2 },
            servedModelId: 'claude-sonnet-x',
            providerCostUsd: null,
            attempts: 1,
            latencyMs: expect.any(Number)
        });
    });

    it('com quem escute, pede a saída em stream e repassa o texto acumulado dos deltas', async () => {
        const { driver, run } = build((_args: readonly string[], _timeout: number, onLine?: (line: string) => void) => {
            const delta = (text: string): string =>
                JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
            onLine?.(JSON.stringify({ type: 'system', subtype: 'init' }));
            onLine?.(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } }));
            onLine?.(delta('Olá, '));
            onLine?.('não é json');
            onLine?.(delta('tudo bem.'));
            return Promise.resolve(outputOf({ result: 'Olá, tudo bem.', stop_reason: 'end_turn' }));
        });
        const seen: string[] = [];

        const result: LlmDriverResult = await driver.generate({
            credentials: { driver: 'gateway', apiKey: '', modelId: 'sonnet' },
            spec: SPEC,
            request: REQUEST,
            onText: (text: string): void => void seen.push(text)
        });

        const args: readonly string[] = run.mock.calls[0]?.[0] as readonly string[];
        expect(flagOf(args, '--output-format')).toBe('stream-json');
        expect(args).toContain('--include-partial-messages');
        expect(seen).toEqual(['Olá, ', 'Olá, tudo bem.']);
        expect(result.text).toBe('Olá, tudo bem.');
    });

    it('sem quem escute, pede a saída em JSON e não passa leitor de linhas', async () => {
        const { driver, run } = build(() => Promise.resolve(outputOf({ result: 'Olá.' })));

        await generate(driver, REQUEST);

        expect(flagOf(run.mock.calls[0]?.[0] as readonly string[], '--output-format')).toBe('json');
        expect(run.mock.calls[0]?.[2]).toBeUndefined();
    });

    it('saída estruturada vai pelo --json-schema e volta como o JSON do structured_output', async () => {
        const schema = { type: 'object', properties: { paragraphs: { type: 'array' } } } as const;
        const { driver, run } = build(() => Promise.resolve(outputOf({ result: 'ignorado', structured_output: { paragraphs: ['a'] } })));

        const result: LlmDriverResult = await generate(driver, { ...REQUEST, responseSchema: schema });

        expect(JSON.parse(flagOf(run.mock.calls[0]?.[0] as readonly string[], '--json-schema') ?? '')).toEqual(schema);
        expect(result.text).toBe('{"paragraphs":["a"]}');
    });

    it('chamada de ferramenta: a ponte lista as ferramentas, guarda a chamada e o driver devolve tool_use sem executar nada', async () => {
        const { driver, run } = build(async (args: readonly string[]) => {
            await callTool(args, 'net_worth', { month: '2026-10' });
            return outputOf({ is_error: true, subtype: 'error_max_turns', result: 'texto antes da ferramenta' });
        });

        const result: LlmDriverResult = await generate(driver, {
            ...REQUEST,
            tools: [{ name: 'net_worth', description: 'Patrimônio', inputSchema: { type: 'object' } }]
        });

        const args: readonly string[] = run.mock.calls[0]?.[0] as readonly string[];
        expect(flagOf(args, '--max-turns')).toBe('1');
        expect(flagOf(args, '--allowedTools')).toBe('mcp__vera__*');
        expect(result).toMatchObject({
            text: '',
            stopReason: 'tool_use',
            toolUses: [{ toolUseId: 'toolu_9', name: 'net_worth', input: { month: '2026-10' } }]
        });
    });

    it('resposta cortada vira max_tokens e system vazio recebe uma instrução neutra', async () => {
        const { driver, run } = build(() => Promise.resolve(outputOf({ result: 'meio', stop_reason: 'max_tokens' })));

        const result: LlmDriverResult = await generate(driver, { ...REQUEST, system: '' });

        expect(flagOf(run.mock.calls[0]?.[0] as readonly string[], '--system-prompt')).toBe(
            'Answer the request in the message, in the format it asks for.'
        );
        expect(result.stopReason).toBe('max_tokens');
    });

    it('erro do claude code sem chamada de ferramenta vira ai.provider_unavailable e é registrado no log', async () => {
        const { driver, logs } = build(() =>
            Promise.resolve(outputOf({ is_error: true, subtype: 'error_during_execution', result: 'falhou' }))
        );

        await expect(generate(driver, REQUEST)).rejects.toMatchObject({
            code: 'ai.provider_unavailable',
            meta: { reason: 'error_during_execution' }
        });
        expect(logs.warn).toHaveBeenCalledWith(expect.objectContaining({ identifier: 'llm-claude-code' }));
    });

    it('recusa imagem ou PDF antes de chamar o claude code', async () => {
        const { driver, run } = build(() => Promise.resolve(outputOf({})));

        await expect(
            generate(driver, {
                ...REQUEST,
                messages: [{ role: 'user', content: [{ kind: 'file', mediaType: 'application/pdf', data: new Uint8Array() }] }]
            })
        ).rejects.toMatchObject({ code: 'ai.unsupported_content', meta: { mediaType: 'application/pdf' } });
        expect(run).not.toHaveBeenCalled();
    });
});

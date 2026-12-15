import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { LogService } from '../../observability/log.service';
import { llmConfig } from '../config/llm.config';
import { LlmProviderUnavailableError, LlmUnsupportedContentError } from '../llm.errors';
import { LlmContentBlock, LlmMessage, LlmStopReason, LlmToolDefinition, LlmToolUse, LlmUsage } from '../llm.types';
import { ClaudeCodeCli, ClaudeCodeLineListener } from './claude-code-cli';
import { ClaudeCodeOutput } from './claude-code-output.schemas';
import { BRIDGE_SERVER_NAME, ClaudeCodeToolBridge } from './claude-code-tool-bridge';
import { streamedTextOf } from './claude-code-stream';
import { transcriptOf } from './claude-code-transcript';
import { LlmDriver, LlmDriverCall, LlmDriverResult } from './llm-driver';

const LOG_IDENTIFIER: string = 'llm-claude-code';
const TOOL_TURNS: number = 1;
const ANSWER_TURNS: number = 3;
const NEUTRAL_SYSTEM: string = 'Answer the request in the message, in the format it asks for.';

const JSON_OUTPUT: readonly string[] = ['--output-format', 'json'];
const STREAM_OUTPUT: readonly string[] = ['--output-format', 'stream-json', '--verbose', '--include-partial-messages'];

const BASE_ARGS: readonly string[] = [
    '-p',
    '--no-session-persistence',
    '--setting-sources',
    '',
    '--disable-slash-commands',
    '--strict-mcp-config',
    '--tools',
    ''
];

export type ClaudeCodeDriverConfig = Pick<ConfigType<typeof llmConfig>, 'LLM_CLAUDE_CODE_TIMEOUT_MS'>;

function mediaTypeOf(messages: readonly LlmMessage[]): string | null {
    const blocks: readonly LlmContentBlock[] = messages.flatMap((message: LlmMessage): readonly LlmContentBlock[] =>
        typeof message.content === 'string' ? [] : message.content
    );
    const media: LlmContentBlock | undefined = blocks.find(
        (block: LlmContentBlock): boolean => block.kind === 'image' || block.kind === 'file'
    );
    return media !== undefined && (media.kind === 'image' || media.kind === 'file') ? media.mediaType : null;
}

function usageOf(output: ClaudeCodeOutput): LlmUsage {
    return {
        inputTokens: output.usage.input_tokens + output.usage.cache_creation_input_tokens,
        outputTokens: output.usage.output_tokens,
        cacheReadTokens: output.usage.cache_read_input_tokens
    };
}

function textOf(output: ClaudeCodeOutput): string {
    if (output.structured_output === undefined || output.structured_output === null) {
        return output.result.trim();
    }
    return JSON.stringify(output.structured_output);
}

@Injectable()
export class ClaudeCodeLlmDriver extends LlmDriver {
    public constructor(
        @Inject(llmConfig.KEY) private readonly config: ClaudeCodeDriverConfig,
        private readonly cli: ClaudeCodeCli,
        private readonly logService: LogService
    ) {
        super();
    }

    public async generate(call: LlmDriverCall): Promise<LlmDriverResult> {
        this.assertTextOnly(call);
        const tools: readonly LlmToolDefinition[] = call.request.tools ?? [];
        const bridge: ClaudeCodeToolBridge | null = tools.length === 0 ? null : await ClaudeCodeToolBridge.listen(tools);
        const startedAt: number = performance.now();
        try {
            const output: ClaudeCodeOutput = await this.runCli(call, bridge);
            return this.resultOf(call, output, bridge?.calls ?? [], Math.round(performance.now() - startedAt));
        } catch (error: unknown) {
            this.logService.warn({
                message: 'claude code generation failed',
                identifier: LOG_IDENTIFIER,
                meta: { task: call.request.task, modelId: call.credentials.modelId, durationMs: Math.round(performance.now() - startedAt) },
                error
            });
            throw error;
        } finally {
            await bridge?.close();
        }
    }

    private async runCli(call: LlmDriverCall, bridge: ClaudeCodeToolBridge | null): Promise<ClaudeCodeOutput> {
        return this.cli.run(this.argsOf(call, bridge), this.config.LLM_CLAUDE_CODE_TIMEOUT_MS, this.listenerOf(call));
    }

    private assertTextOnly(call: LlmDriverCall): void {
        const mediaType: string | null = mediaTypeOf(call.request.messages);
        if (mediaType !== null) {
            throw new LlmUnsupportedContentError(call.request.task, mediaType);
        }
    }

    private argsOf(call: LlmDriverCall, bridge: ClaudeCodeToolBridge | null): string[] {
        const turns: number = bridge === null ? ANSWER_TURNS : TOOL_TURNS;
        const output: readonly string[] = this.listenerOf(call) === undefined ? JSON_OUTPUT : STREAM_OUTPUT;
        const args: string[] = [
            ...BASE_ARGS,
            ...output,
            '--max-turns',
            String(turns),
            '--model',
            call.credentials.modelId,
            ...this.mcpArgs(bridge)
        ];
        args.push('--system-prompt', call.request.system.length === 0 ? NEUTRAL_SYSTEM : call.request.system);
        if (call.request.responseSchema !== undefined) {
            args.push('--json-schema', JSON.stringify(call.request.responseSchema));
        }
        args.push('--', transcriptOf(call.request.messages));
        return args;
    }

    private listenerOf(call: LlmDriverCall): ClaudeCodeLineListener | undefined {
        if (call.onText === undefined || call.request.responseSchema !== undefined) {
            return undefined;
        }
        return streamedTextOf(call.onText);
    }

    private mcpArgs(bridge: ClaudeCodeToolBridge | null): string[] {
        if (bridge === null) {
            return ['--mcp-config', JSON.stringify({ mcpServers: {} })];
        }
        const config: string = JSON.stringify({ mcpServers: { [BRIDGE_SERVER_NAME]: { type: 'http', url: bridge.url } } });
        return ['--mcp-config', config, '--allowedTools', `mcp__${BRIDGE_SERVER_NAME}__*`];
    }

    private resultOf(call: LlmDriverCall, output: ClaudeCodeOutput, toolUses: readonly LlmToolUse[], latencyMs: number): LlmDriverResult {
        if (toolUses.length === 0 && output.is_error) {
            throw new LlmProviderUnavailableError(output.subtype ?? 'claude_code_error', 1, new Error(output.result.slice(0, 300)));
        }
        this.logFinished(call, output, toolUses.length, latencyMs);
        return {
            text: toolUses.length > 0 ? '' : textOf(output),
            toolUses: [...toolUses],
            stopReason: this.stopReasonOf(output, toolUses),
            usage: usageOf(output),
            servedModelId: Object.keys(output.modelUsage)[0] ?? null,
            providerCostUsd: null,
            attempts: 1,
            latencyMs
        };
    }

    private logFinished(call: LlmDriverCall, output: ClaudeCodeOutput, toolCalls: number, latencyMs: number): void {
        this.logService.info({
            message: 'claude code generation finished',
            identifier: LOG_IDENTIFIER,
            meta: {
                task: call.request.task,
                modelId: call.credentials.modelId,
                latencyMs,
                turns: output.num_turns,
                toolCalls,
                notionalCostUsd: output.total_cost_usd
            }
        });
    }

    private stopReasonOf(output: ClaudeCodeOutput, toolUses: readonly LlmToolUse[]): LlmStopReason {
        if (toolUses.length > 0) {
            return 'tool_use';
        }
        return output.stop_reason === 'max_tokens' ? 'max_tokens' : 'end';
    }
}

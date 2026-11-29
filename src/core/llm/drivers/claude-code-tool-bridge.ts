import { createServer, IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { IdUtil } from '../../../shared/utils/id.util';
import { JsonValue, LlmToolDefinition, LlmToolUse } from '../llm.types';

export const BRIDGE_SERVER_NAME: string = 'vera';

const SERVER_VERSION: string = '1.0.0';
const PROTOCOL_VERSION: string = '2025-06-18';
const LOOPBACK: string = '127.0.0.1';
const MCP_PATH: string = '/mcp';
const TOOL_USE_ID_META: string = 'claudecode/toolUseId';
const HTTP_OK: number = 200;
const HTTP_ACCEPTED: number = 202;
const HTTP_METHOD_NOT_ALLOWED: number = 405;
const METHOD_NOT_FOUND: number = -32601;
const INVALID_REQUEST: number = -32600;
const DEFERRED_RESULT: string = 'The result comes in the next message.';

interface RpcRequest {
    readonly id?: JsonValue;
    readonly method?: string;
    readonly params?: Record<string, unknown>;
}

type RpcOutcome = { readonly result: unknown } | { readonly error: { readonly code: number; readonly message: string } };

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rpcOf(raw: string): RpcRequest {
    try {
        const parsed: unknown = raw.length === 0 ? {} : JSON.parse(raw);
        return isRecord(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

export class ClaudeCodeToolBridge {
    private readonly http: HttpServer;
    private readonly captured: LlmToolUse[] = [];
    private port: number = 0;

    private constructor(private readonly tools: readonly LlmToolDefinition[]) {
        this.http = createServer((request: IncomingMessage, response: ServerResponse): void => {
            void this.handle(request, response);
        });
    }

    public static async listen(tools: readonly LlmToolDefinition[]): Promise<ClaudeCodeToolBridge> {
        const bridge: ClaudeCodeToolBridge = new ClaudeCodeToolBridge(tools);
        await new Promise<void>((resolve: () => void): void => {
            bridge.http.listen(0, LOOPBACK, resolve);
        });
        bridge.port = (bridge.http.address() as AddressInfo).port;
        return bridge;
    }

    public get url(): string {
        return `http://${LOOPBACK}:${String(this.port)}${MCP_PATH}`;
    }

    public get calls(): readonly LlmToolUse[] {
        return this.captured;
    }

    public close(): Promise<void> {
        return new Promise<void>((resolve: () => void): void => {
            this.http.closeAllConnections();
            this.http.close((): void => {
                resolve();
            });
        });
    }

    private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
        if (request.method !== 'POST') {
            this.reply(response, HTTP_METHOD_NOT_ALLOWED, {
                jsonrpc: '2.0',
                error: { code: INVALID_REQUEST, message: 'use POST' },
                id: null
            });
            return;
        }
        const rpc: RpcRequest = rpcOf(await this.bodyOf(request));
        if (rpc.id === undefined) {
            response.writeHead(HTTP_ACCEPTED).end();
            return;
        }
        this.reply(response, HTTP_OK, { jsonrpc: '2.0', id: rpc.id, ...this.dispatch(rpc) });
    }

    private dispatch(rpc: RpcRequest): RpcOutcome {
        const params: Record<string, unknown> = rpc.params ?? {};
        const handlers: Readonly<Record<string, () => unknown>> = {
            initialize: (): unknown => this.initialize(params),
            ping: (): unknown => ({}),
            'tools/list': (): unknown => ({ tools: this.tools.map((tool: LlmToolDefinition): unknown => this.toolOf(tool)) }),
            'tools/call': (): unknown => this.capture(params)
        };
        const handler: (() => unknown) | undefined = handlers[rpc.method ?? ''];
        if (handler === undefined) {
            return { error: { code: METHOD_NOT_FOUND, message: `method ${rpc.method ?? '?'} is not supported` } };
        }
        return { result: handler() };
    }

    private initialize(params: Record<string, unknown>): unknown {
        const requested: unknown = params['protocolVersion'];
        return {
            protocolVersion: typeof requested === 'string' ? requested : PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: BRIDGE_SERVER_NAME, version: SERVER_VERSION }
        };
    }

    private toolOf(tool: LlmToolDefinition): unknown {
        return { name: tool.name, description: tool.description, inputSchema: { ...tool.inputSchema, type: 'object' } };
    }

    private capture(params: Record<string, unknown>): unknown {
        const meta: unknown = params['_meta'];
        const toolUseId: unknown = isRecord(meta) ? meta[TOOL_USE_ID_META] : undefined;
        const name: unknown = params['name'];
        this.captured.push({
            toolUseId: typeof toolUseId === 'string' ? toolUseId : IdUtil.newId(),
            name: typeof name === 'string' ? name : '',
            input: (params['arguments'] ?? {}) as JsonValue
        });
        return { content: [{ type: 'text', text: DEFERRED_RESULT }], isError: false };
    }

    private async bodyOf(request: IncomingMessage): Promise<string> {
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
            chunks.push(chunk as Buffer);
        }
        return Buffer.concat(chunks).toString('utf8');
    }

    private reply(response: ServerResponse, status: number, body: unknown): void {
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    }
}

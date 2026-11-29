import { afterEach, describe, expect, it } from 'vitest';
import { LlmToolDefinition } from '../llm.types';
import { ClaudeCodeToolBridge } from './claude-code-tool-bridge';

interface RpcResponse {
    readonly id?: unknown;
    readonly result?: Record<string, unknown>;
    readonly error?: { readonly code: number; readonly message: string };
}

const TOOLS: readonly LlmToolDefinition[] = [
    { name: 'net_worth', description: 'Patrimônio do mês', inputSchema: { properties: { month: { type: 'string' } } } }
];

async function rpc(
    bridge: ClaudeCodeToolBridge,
    body: unknown,
    method: string = 'POST'
): Promise<{ status: number; json: RpcResponse | null }> {
    const response: Response = await fetch(bridge.url, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {})
    });
    const text: string = await response.text();
    return { status: response.status, json: text.length === 0 ? null : (JSON.parse(text) as RpcResponse) };
}

describe('ClaudeCodeToolBridge', () => {
    let bridge: ClaudeCodeToolBridge | null = null;

    afterEach(async () => {
        await bridge?.close();
        bridge = null;
    });

    it('escuta só no loopback e responde o handshake do MCP', async () => {
        bridge = await ClaudeCodeToolBridge.listen(TOOLS);

        const init = await rpc(bridge, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });

        expect(bridge.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
        expect(init.json?.result).toMatchObject({ protocolVersion: '2025-03-26', serverInfo: { name: 'vera' } });
        expect((await rpc(bridge, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
        expect((await rpc(bridge, { jsonrpc: '2.0', id: 2, method: 'ping' })).json?.result).toEqual({});
    });

    it('lista as ferramentas do pedido com o schema de objeto', async () => {
        bridge = await ClaudeCodeToolBridge.listen(TOOLS);

        const listed = await rpc(bridge, { jsonrpc: '2.0', id: 1, method: 'tools/list' });

        expect(listed.json?.result).toEqual({
            tools: [
                {
                    name: 'net_worth',
                    description: 'Patrimônio do mês',
                    inputSchema: { type: 'object', properties: { month: { type: 'string' } } }
                }
            ]
        });
    });

    it('guarda a chamada de ferramenta sem executá-la, com o id que o claude code manda', async () => {
        bridge = await ClaudeCodeToolBridge.listen(TOOLS);

        const called = await rpc(bridge, {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'net_worth', arguments: { month: '2026-10' }, _meta: { 'claudecode/toolUseId': 'toolu_1' } }
        });
        await rpc(bridge, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'net_worth' } });

        expect(called.json?.result).toMatchObject({ isError: false });
        expect(bridge.calls[0]).toEqual({ toolUseId: 'toolu_1', name: 'net_worth', input: { month: '2026-10' } });
        expect(bridge.calls[1]).toMatchObject({ name: 'net_worth', input: {} });
        expect(bridge.calls[1]?.toolUseId).toEqual(expect.any(String));
    });

    it('recusa método desconhecido, verbo que não é POST e corpo que não é JSON', async () => {
        bridge = await ClaudeCodeToolBridge.listen(TOOLS);

        const unknown = await rpc(bridge, { jsonrpc: '2.0', id: 5, method: 'resources/list' });
        const get = await rpc(bridge, null, 'GET');
        const broken: Response = await fetch(bridge.url, { method: 'POST', body: 'x' });

        expect(unknown.json?.error?.code).toBe(-32601);
        expect(get.status).toBe(405);
        expect(broken.status).toBe(202);
    });
});

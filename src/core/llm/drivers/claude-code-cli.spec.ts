import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ClaudeCodeCli } from './claude-code-cli';
import { ClaudeCodeOutput } from './claude-code-output.schemas';

const dir: string = mkdtempSync(join(tmpdir(), 'vera-claude-code-cli-'));

class ScriptedCli extends ClaudeCodeCli {
    public constructor(protected override readonly binary: string) {
        super();
    }
}

function cliOf(name: string, script: string): ClaudeCodeCli {
    const path: string = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${script}\n`);
    chmodSync(path, 0o755);
    return new ScriptedCli(path);
}

const OUTPUT: string = JSON.stringify({
    is_error: false,
    result: 'Pronto.',
    stop_reason: 'end_turn',
    num_turns: 1,
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 200 },
    modelUsage: { 'claude-sonnet': {} }
});

describe('ClaudeCodeCli', () => {
    afterAll(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it('roda o binário com os argumentos e devolve a saída JSON tipada', async () => {
        const cli: ClaudeCodeCli = cliOf('ok', `[ "$1 $2" = "-p oi" ] || exit 9; echo '${OUTPUT}'`);

        const output: ClaudeCodeOutput = await cli.run(['-p', 'oi'], 5_000);

        expect(output.result).toBe('Pronto.');
        expect(output.usage.cache_creation_input_tokens).toBe(200);
    });

    it('em stream, entrega cada linha assim que chega e lê o resultado da última linha', async () => {
        const cli: ClaudeCodeCli = cliOf('stream', `printf '{"type":"stream_event"}\\n{"type":"x",'; printf '"n":1}\\n'; echo '${OUTPUT}'`);
        const lines: string[] = [];

        const output: ClaudeCodeOutput = await cli.run([], 5_000, (line: string): void => void lines.push(line));

        expect(lines).toEqual(['{"type":"stream_event"}', '{"type":"x","n":1}', OUTPUT]);
        expect(output.result).toBe('Pronto.');
    });

    it('devolve a saída JSON mesmo quando o claude sai com código diferente de zero', async () => {
        const cli: ClaudeCodeCli = cliOf('max-turns', `echo '{"is_error":true,"subtype":"error_max_turns"}'; exit 1`);

        const output: ClaudeCodeOutput = await cli.run([], 5_000);

        expect(output).toMatchObject({ is_error: true, subtype: 'error_max_turns' });
    });

    it('roda numa pasta neutra, sem a marca de sessão aninhada e sem a chave do gateway no ambiente', async () => {
        vi.stubEnv('CLAUDECODE', '1');
        vi.stubEnv('AI_GATEWAY_API_KEY', 'segredo');
        const cli: ClaudeCodeCli = cliOf('env', 'echo "{\\"result\\":\\"$(pwd)|${CLAUDECODE:-}|${AI_GATEWAY_API_KEY:-}\\"}"');

        const output: ClaudeCodeOutput = await cli.run([], 5_000);
        vi.unstubAllEnvs();

        expect(output.result).toBe(`${join(tmpdir(), 'vera-claude-code')}||`);
    });

    it('saída que não é JSON vira ai.provider_unavailable com o motivo invalid_response', async () => {
        const cli: ClaudeCodeCli = cliOf('broken', 'echo "nada" ; echo "falhou" >&2; exit 2');

        await expect(cli.run([], 5_000)).rejects.toMatchObject({ code: 'ai.provider_unavailable', meta: { reason: 'invalid_response' } });
    });

    it('mata o processo no tempo limite', async () => {
        const cli: ClaudeCodeCli = cliOf('slow', 'sleep 5');

        await expect(cli.run([], 100)).rejects.toMatchObject({ meta: { reason: 'timeout' } });
    });

    it('binário ausente vira ai.provider_unavailable com o motivo unreachable', async () => {
        const cli: ClaudeCodeCli = new ScriptedCli(join(dir, 'nao-existe'));

        await expect(cli.run([], 1_000)).rejects.toMatchObject({ meta: { reason: 'unreachable' } });
    });
});

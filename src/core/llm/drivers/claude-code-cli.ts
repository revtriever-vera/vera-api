import { ChildProcess, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { LlmProviderUnavailableError } from '../llm.errors';
import { ClaudeCodeOutput, claudeCodeOutputSchema } from './claude-code-output.schemas';

const DEFAULT_BINARY: string = 'claude';
const NEUTRAL_DIRECTORY_NAME: string = 'vera-claude-code';
const NESTED_SESSION_MARKERS: ReadonlySet<string> = new Set(['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']);
const LEAKED_KEYS: ReadonlySet<string> = new Set(['AI_GATEWAY_API_KEY', 'VERCEL_AI_GATEWAY_API_KEY', 'EVALS_API_KEY']);
const STDERR_TAIL_CHARS: number = 300;

interface ProcessExit {
    readonly code: number | null;
    readonly stdout: string;
    readonly stderr: string;
    readonly timedOut: boolean;
}

interface CollectedOutput {
    stdout: string;
    stderr: string;
    timedOut: boolean;
}

export type ClaudeCodeLineListener = (line: string) => void;

const LINE_BREAK: string = '\n';

function neutralDirectory(): string {
    const directory: string = join(tmpdir(), NEUTRAL_DIRECTORY_NAME);
    mkdirSync(directory, { recursive: true });
    return directory;
}

function parsedOf(text: string): ClaudeCodeOutput | null {
    try {
        const parsed: ReturnType<typeof claudeCodeOutputSchema.safeParse> = claudeCodeOutputSchema.safeParse(JSON.parse(text));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

function outputOf(stdout: string): ClaudeCodeOutput | null {
    return parsedOf(stdout) ?? parsedOf(stdout.slice(stdout.lastIndexOf(LINE_BREAK) + 1));
}

@Injectable()
export class ClaudeCodeCli {
    protected readonly binary: string = DEFAULT_BINARY;

    public async run(args: readonly string[], timeoutMs: number, onLine?: ClaudeCodeLineListener): Promise<ClaudeCodeOutput> {
        const exit: ProcessExit = await this.spawn(args, timeoutMs, onLine);
        if (exit.timedOut) {
            throw new LlmProviderUnavailableError('timeout', 1);
        }
        const output: ClaudeCodeOutput | null = outputOf(exit.stdout.trim());
        if (output === null) {
            const detail: string = `claude exited with ${String(exit.code)}: ${exit.stderr.trim().slice(-STDERR_TAIL_CHARS)}`;
            throw new LlmProviderUnavailableError('invalid_response', 1, new Error(detail));
        }
        return output;
    }

    private spawn(args: readonly string[], timeoutMs: number, onLine: ClaudeCodeLineListener | undefined): Promise<ProcessExit> {
        return new Promise<ProcessExit>((resolve: (exit: ProcessExit) => void, reject: (error: unknown) => void): void => {
            const child: ChildProcess = spawn(this.binary, args, {
                stdio: ['ignore', 'pipe', 'pipe'],
                env: this.envOf(),
                cwd: neutralDirectory(),
                detached: true
            });
            const exit: CollectedOutput = this.collect(child, onLine);
            const timer: NodeJS.Timeout = this.deadline(child, exit, timeoutMs);
            child.on('error', (error: Error): void => {
                clearTimeout(timer);
                reject(new LlmProviderUnavailableError('unreachable', 1, error));
            });
            child.on('close', (code: number | null): void => {
                clearTimeout(timer);
                resolve({ code, ...exit });
            });
        });
    }

    private deadline(child: ChildProcess, exit: CollectedOutput, timeoutMs: number): NodeJS.Timeout {
        return setTimeout((): void => {
            exit.timedOut = true;
            this.killTree(child);
        }, timeoutMs);
    }

    private collect(child: ChildProcess, onLine: ClaudeCodeLineListener | undefined): CollectedOutput {
        const exit: CollectedOutput = { stdout: '', stderr: '', timedOut: false };
        let pending: string = '';
        child.stdout?.setEncoding('utf8');
        child.stdout?.on('data', (text: string): void => {
            exit.stdout += text;
            if (onLine === undefined) {
                return;
            }
            const lines: string[] = (pending + text).split(LINE_BREAK);
            pending = lines.pop() ?? '';
            lines.forEach(onLine);
        });
        child.stderr?.on('data', (chunk: Buffer): void => {
            exit.stderr += chunk.toString('utf8');
        });
        return exit;
    }

    private killTree(child: ChildProcess): void {
        if (child.pid === undefined) {
            return;
        }
        try {
            process.kill(-child.pid, 'SIGKILL');
        } catch {
            child.kill('SIGKILL');
        }
    }

    private envOf(): NodeJS.ProcessEnv {
        return Object.fromEntries(
            Object.entries(process.env).filter(
                ([key]: [string, string | undefined]): boolean => !NESTED_SESSION_MARKERS.has(key) && !LEAKED_KEYS.has(key)
            )
        );
    }
}

import { loadEnvFile } from 'node:process';
import { ClaudeCodeCli } from '../../src/core/llm/drivers/claude-code-cli';
import { ClaudeCodeLlmDriver } from '../../src/core/llm/drivers/claude-code-llm.driver';
import { GatewayLlmDriver } from '../../src/core/llm/drivers/gateway-llm.driver';
import { LlmDriver } from '../../src/core/llm/drivers/llm-driver';
import { MockLlmDriver } from '../../src/core/llm/drivers/mock-llm.driver';
import { OpenAiCompatibleLlmDriver } from '../../src/core/llm/drivers/openai-compatible-llm.driver';
import { LlmCredentials } from '../../src/core/llm/llm.types';
import { LogService } from '../../src/core/observability/log.service';

import { EVAL_MODES } from './cli.schemas';

export type EvalMode = (typeof EVAL_MODES)[number];

export interface EngineOptions {
    readonly mode: EvalMode;
    readonly baseUrl: string | undefined;
    readonly model: string | undefined;
    readonly maxUsd: number;
}

export class BudgetExceededError extends Error {
    public constructor(spentUsd: number, maxUsd: number) {
        super(`spent US$ ${spentUsd.toFixed(4)} of the US$ ${maxUsd.toFixed(2)} budget`);
    }
}

const DEFAULT_MODEL_ID: string = 'meta/muse-spark-1.3-contributor';
const DEFAULT_USD_BRL: number = 5.5;
const DEFAULT_CLAUDE_CODE_MODEL: string = 'sonnet';
const DEFAULT_CLAUDE_CODE_TIMEOUT_MS: number = 180_000;
const SILENT_LOG: Pick<LogService, 'info' | 'warn' | 'error'> = {
    info: (): void => undefined,
    warn: (): void => undefined,
    error: (): void => undefined
};

export class Engine {
    public spentUsd: number = 0;

    public constructor(
        public readonly mode: EvalMode,
        public readonly driver: LlmDriver,
        public readonly credentials: LlmCredentials,
        public readonly usdBrl: number,
        private readonly maxUsd: number
    ) {}

    public assertBudget(): void {
        if (this.spentUsd >= this.maxUsd) {
            throw new BudgetExceededError(this.spentUsd, this.maxUsd);
        }
    }

    public mock(): MockLlmDriver | null {
        return this.driver instanceof MockLlmDriver ? this.driver : null;
    }
}

export function secretsLoaded(): void {
    const file: string | undefined = process.env['EVALS_SECRETS_FILE'];
    if (file === undefined || file === '') {
        throw new Error('live mode needs EVALS_SECRETS_FILE pointing to a local file outside the repository');
    }
    loadEnvFile(file);
    if (process.env['LLM_DRIVER'] !== 'live') {
        throw new Error('live mode needs LLM_DRIVER=live');
    }
}

function liveEngine(options: EngineOptions, usdBrl: number): Engine {
    secretsLoaded();
    const modelId: string = options.model ?? process.env['LLM_MODEL_ID'] ?? DEFAULT_MODEL_ID;
    const logs: LogService = SILENT_LOG as LogService;
    if (options.baseUrl !== undefined) {
        const apiKey: string = process.env['EVALS_API_KEY'] ?? gatewayKey();
        const credentials: LlmCredentials = { driver: 'openai_compatible', baseUrl: options.baseUrl, apiKey, modelId };
        return new Engine('live', new OpenAiCompatibleLlmDriver(logs), credentials, usdBrl, options.maxUsd);
    }
    return new Engine('live', new GatewayLlmDriver(logs), { driver: 'gateway', apiKey: gatewayKey(), modelId }, usdBrl, options.maxUsd);
}

export function gatewayKey(): string {
    const key: string | undefined = process.env['AI_GATEWAY_API_KEY'] ?? process.env['VERCEL_AI_GATEWAY_API_KEY'];
    if (key === undefined || key === '') {
        throw new Error('no gateway key in the secrets file (AI_GATEWAY_API_KEY or VERCEL_AI_GATEWAY_API_KEY)');
    }
    return key;
}

function claudeCodeEngine(options: EngineOptions, usdBrl: number): Engine {
    const modelId: string = options.model ?? process.env['LLM_CLAUDE_CODE_MODEL'] ?? DEFAULT_CLAUDE_CODE_MODEL;
    const timeoutMs: number = Number(process.env['LLM_CLAUDE_CODE_TIMEOUT_MS'] ?? DEFAULT_CLAUDE_CODE_TIMEOUT_MS);
    const driver: ClaudeCodeLlmDriver = new ClaudeCodeLlmDriver(
        { LLM_CLAUDE_CODE_TIMEOUT_MS: timeoutMs },
        new ClaudeCodeCli(),
        SILENT_LOG as LogService
    );
    return new Engine('claude-code', driver, { driver: 'gateway', apiKey: '', modelId }, usdBrl, options.maxUsd);
}

export function engineOf(options: EngineOptions): Engine {
    const usdBrl: number = Number(process.env['EVALS_USD_BRL'] ?? DEFAULT_USD_BRL);
    if (options.mode === 'live') {
        return liveEngine(options, usdBrl);
    }
    if (options.mode === 'claude-code') {
        return claudeCodeEngine(options, usdBrl);
    }
    return new Engine('mock', new MockLlmDriver(), { driver: 'gateway', apiKey: '', modelId: 'mock' }, usdBrl, options.maxUsd);
}

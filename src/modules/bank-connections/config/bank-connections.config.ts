import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { stripTrailing } from '../../../shared/utils/strip-trailing';

export const MALVO_DRIVERS = ['live', 'mock', 'off'] as const;
export type MalvoDriver = (typeof MALVO_DRIVERS)[number];

const DEFAULT_BASE_URL: string = 'https://api.malvo.io';
const DEFAULT_APP_URL: string = 'http://localhost:5173';
const DEFAULT_TIMEOUT_MS: number = 10_000;
const DEFAULT_AUTH_PATH: string = '/auth';
const DEFAULT_CONNECTORS_PATH: string = '/connectors';
const DEFAULT_ITEM_PATH: string = '/items';
const DEFAULT_ACCOUNTS_PATH: string = '/accounts';
const DEFAULT_TRANSACTIONS_PATH: string = '/v2/transactions';
const DEFAULT_SYNC_JOBS_PER_MINUTE: number = 30;
const DEFAULT_SYNC_SPACING_MS: number = 2000;
const DEFAULT_INITIAL_HISTORY_DAYS: number = 365;
const MAX_HISTORY_DAYS: number = 1825;

function blankAsUndefined(value: unknown): unknown {
    return typeof value === 'string' && value.trim().length === 0 ? undefined : value;
}

function optionalText(): z.ZodType<string | undefined, z.ZodTypeDef, unknown> {
    return z.preprocess(blankAsUndefined, z.string().trim().min(1).optional());
}

function apiPath(fallback: string): z.ZodType<string, z.ZodTypeDef, unknown> {
    return z.preprocess(
        blankAsUndefined,
        z
            .string()
            .trim()
            .regex(/^\/[A-Za-z0-9/_-]*$/)
            .default(fallback)
    );
}

function hasPublicHttpsHost(parsed: URL): boolean {
    const host: string = parsed.hostname.toLowerCase();
    return (
        parsed.protocol === 'https:' &&
        parsed.username === '' &&
        parsed.password === '' &&
        host !== '' &&
        host !== 'localhost' &&
        !host.endsWith('.localhost')
    );
}

function isPublicHttpsUrl(value: string): boolean {
    try {
        return hasPublicHttpsHost(new URL(value));
    } catch {
        return false;
    }
}

const httpsUrl = z.string().trim().url().refine(isPublicHttpsUrl);

const flag = z.preprocess(blankAsUndefined, z.enum(['true', 'false']).default('false'));

const schema = z.object({
    MALVO_DRIVER: z.preprocess(blankAsUndefined, z.enum(MALVO_DRIVERS).optional()),
    MALVO_CLIENT_ID: optionalText(),
    MALVO_CLIENT_SECRET: optionalText(),
    MALVO_WEBHOOK_SECRET: optionalText(),
    MALVO_WEBHOOK_BASE_URL: z.preprocess(blankAsUndefined, httpsUrl.optional()),
    MALVO_BASE_URL: z.preprocess(blankAsUndefined, z.string().trim().url().default(DEFAULT_BASE_URL)),
    APP_URL: z.preprocess(blankAsUndefined, z.string().trim().url().default(DEFAULT_APP_URL)),
    MALVO_HTTP_TIMEOUT_MS: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(DEFAULT_TIMEOUT_MS)),
    MALVO_AUTH_PATH: apiPath(DEFAULT_AUTH_PATH),
    MALVO_CONNECTORS_PATH: apiPath(DEFAULT_CONNECTORS_PATH),
    MALVO_ITEM_PATH: apiPath(DEFAULT_ITEM_PATH),
    MALVO_ACCOUNTS_PATH: apiPath(DEFAULT_ACCOUNTS_PATH),
    MALVO_TRANSACTIONS_PATH: apiPath(DEFAULT_TRANSACTIONS_PATH),
    MALVO_INCLUDE_SANDBOX: flag,
    MALVO_SYNC_JOBS_PER_MINUTE: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(DEFAULT_SYNC_JOBS_PER_MINUTE)),
    MALVO_SYNC_SPACING_MS: z.preprocess(blankAsUndefined, z.coerce.number().int().nonnegative().default(DEFAULT_SYNC_SPACING_MS)),
    MALVO_INITIAL_HISTORY_DAYS: z.preprocess(
        blankAsUndefined,
        z.coerce.number().int().positive().max(MAX_HISTORY_DAYS).default(DEFAULT_INITIAL_HISTORY_DAYS)
    ),
    MALVO_SHIFT_INSTALLMENT_DATES: flag,
    MOCK_MALVO_FORCE_401: flag,
    MOCK_MALVO_REVOKED_ITEMS: optionalText()
});

type Parsed = z.infer<typeof schema>;

type LiveCredentialKey = 'MALVO_CLIENT_ID' | 'MALVO_CLIENT_SECRET' | 'MALVO_WEBHOOK_SECRET';

const LIVE_REQUIRED_VARS: readonly LiveCredentialKey[] = ['MALVO_CLIENT_ID', 'MALVO_CLIENT_SECRET', 'MALVO_WEBHOOK_SECRET'];

export interface BankConnectionsSettings {
    /** Fora do local, ausente vira `off` e `mock` é recusado no boot. */
    readonly MALVO_DRIVER: MalvoDriver;
    /** Falso quando `MALVO_DRIVER=off`: sincronizar responde 503 `connections.provider_disabled`. */
    readonly MALVO_ENABLED: boolean;
    readonly MALVO_CLIENT_ID: string | null;
    readonly MALVO_CLIENT_SECRET: string | null;
    /** Segredo HMAC-SHA256 da aplicação (`whsec_...`) usado para validar `Malvo-Signature` em `POST /webhooks/malvo`. */
    readonly MALVO_WEBHOOK_SECRET: string | null;
    /** URL pública da API, em https (sem localhost), para enviar `webhookUrl` na criação do Item. Nula omite o campo. */
    readonly MALVO_WEBHOOK_BASE_URL: string | null;
    readonly MALVO_BASE_URL: string;
    readonly APP_URL: string;
    readonly MALVO_HTTP_TIMEOUT_MS: number;
    readonly MALVO_AUTH_PATH: string;
    readonly MALVO_CONNECTORS_PATH: string;
    readonly MALVO_ITEM_PATH: string;
    readonly MALVO_ACCOUNTS_PATH: string;
    readonly MALVO_TRANSACTIONS_PATH: string;
    readonly MALVO_INCLUDE_SANDBOX: boolean;
    readonly MALVO_SYNC_JOBS_PER_MINUTE: number;
    readonly MALVO_SYNC_SPACING_MS: number;
    readonly MALVO_INITIAL_HISTORY_DAYS: number;
    readonly MALVO_SHIFT_INSTALLMENT_DATES: boolean;
    readonly MOCK_MALVO_FORCE_401: boolean;
    readonly MOCK_MALVO_REVOKED_ITEMS: readonly string[];
}

function resolveDriver(raw: MalvoDriver | undefined, isLocal: boolean): MalvoDriver {
    if (!isLocal && raw === 'mock') {
        throw new Error('MALVO_DRIVER=mock is only allowed when IS_LOCAL=true');
    }
    return raw ?? (isLocal ? 'mock' : 'off');
}

function assertLiveCredentials(parsed: Parsed, driver: MalvoDriver): void {
    if (driver !== 'live') {
        return;
    }
    const missing: LiveCredentialKey[] = LIVE_REQUIRED_VARS.filter((name: LiveCredentialKey): boolean => parsed[name] === undefined);
    if (missing.length > 0) {
        throw new Error(`Missing required environment variables for MALVO_DRIVER=live: ${missing.join(', ')}`);
    }
}

function revokedItemsOf(raw: string | undefined): string[] {
    return (raw ?? '')
        .split(',')
        .map((entry: string): string => entry.trim().toLowerCase())
        .filter((entry: string): boolean => entry.length > 0);
}

type SyncSettings = Pick<
    BankConnectionsSettings,
    | 'MALVO_AUTH_PATH'
    | 'MALVO_CONNECTORS_PATH'
    | 'MALVO_ITEM_PATH'
    | 'MALVO_ACCOUNTS_PATH'
    | 'MALVO_TRANSACTIONS_PATH'
    | 'MALVO_INCLUDE_SANDBOX'
    | 'MALVO_SYNC_JOBS_PER_MINUTE'
    | 'MALVO_SYNC_SPACING_MS'
    | 'MALVO_INITIAL_HISTORY_DAYS'
    | 'MALVO_SHIFT_INSTALLMENT_DATES'
>;

function syncSettingsOf(parsed: Parsed): SyncSettings {
    return {
        MALVO_AUTH_PATH: parsed.MALVO_AUTH_PATH,
        MALVO_CONNECTORS_PATH: parsed.MALVO_CONNECTORS_PATH,
        MALVO_ITEM_PATH: parsed.MALVO_ITEM_PATH,
        MALVO_ACCOUNTS_PATH: parsed.MALVO_ACCOUNTS_PATH,
        MALVO_TRANSACTIONS_PATH: parsed.MALVO_TRANSACTIONS_PATH,
        MALVO_INCLUDE_SANDBOX: parsed.MALVO_INCLUDE_SANDBOX === 'true',
        MALVO_SYNC_JOBS_PER_MINUTE: parsed.MALVO_SYNC_JOBS_PER_MINUTE,
        MALVO_SYNC_SPACING_MS: parsed.MALVO_SYNC_SPACING_MS,
        MALVO_INITIAL_HISTORY_DAYS: parsed.MALVO_INITIAL_HISTORY_DAYS,
        MALVO_SHIFT_INSTALLMENT_DATES: parsed.MALVO_SHIFT_INSTALLMENT_DATES === 'true'
    };
}

function optionalBaseUrl(value: string | undefined): string | null {
    return value === undefined ? null : stripTrailing(value, '/');
}

export function parseBankConnectionsConfig(env: NodeJS.ProcessEnv): BankConnectionsSettings {
    const parsed: Parsed = schema.parse(env);
    const driver: MalvoDriver = resolveDriver(parsed.MALVO_DRIVER, env['IS_LOCAL'] === 'true');
    assertLiveCredentials(parsed, driver);
    return {
        MALVO_DRIVER: driver,
        MALVO_ENABLED: driver !== 'off',
        MALVO_CLIENT_ID: parsed.MALVO_CLIENT_ID ?? null,
        MALVO_CLIENT_SECRET: parsed.MALVO_CLIENT_SECRET ?? null,
        MALVO_WEBHOOK_SECRET: parsed.MALVO_WEBHOOK_SECRET ?? null,
        MALVO_WEBHOOK_BASE_URL: optionalBaseUrl(parsed.MALVO_WEBHOOK_BASE_URL),
        MALVO_BASE_URL: stripTrailing(parsed.MALVO_BASE_URL, '/'),
        APP_URL: stripTrailing(parsed.APP_URL, '/'),
        MALVO_HTTP_TIMEOUT_MS: parsed.MALVO_HTTP_TIMEOUT_MS,
        ...syncSettingsOf(parsed),
        MOCK_MALVO_FORCE_401: parsed.MOCK_MALVO_FORCE_401 === 'true',
        MOCK_MALVO_REVOKED_ITEMS: revokedItemsOf(parsed.MOCK_MALVO_REVOKED_ITEMS)
    };
}

export const bankConnectionsConfig = registerAs('bankConnections', (): BankConnectionsSettings => parseBankConnectionsConfig(process.env));

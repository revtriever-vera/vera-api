import { stripTrailing } from '../../../shared/utils/strip-trailing';
import { registerAs } from '@nestjs/config';
import { z } from 'zod';

function blankAsUndefined(value: unknown): unknown {
    return typeof value === 'string' && value.trim().length === 0 ? undefined : value;
}

const DEFAULT_BASE_URL: string = 'https://api.pluggy.ai';
const DEFAULT_TIMEOUT_MS: number = 10_000;
const DEFAULT_AUTH_PATH: string = '/auth';
const DEFAULT_ITEM_PATH: string = '/items';
const DEFAULT_CONNECT_TOKEN_PATH: string = '/connect_token';
const DEFAULT_CONNECTORS_PATH: string = '/connectors';
const DEFAULT_ACCOUNTS_PATH: string = '/accounts';
const DEFAULT_TRANSACTIONS_V2_PATH: string = '/v2/transactions';
const DEFAULT_TRANSACTIONS_LEGACY_PATH: string = '/transactions';
const DEFAULT_SYNC_JOBS_PER_MINUTE: number = 30;
const DEFAULT_SYNC_SPACING_MS: number = 2000;
const DEFAULT_INITIAL_HISTORY_DAYS: number = 365;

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

const MAX_HISTORY_DAYS: number = 1825;

const httpsUrl = z
    .string()
    .trim()
    .url()
    .refine((value: string): boolean => value.startsWith('https://'));

const flag = z.preprocess(blankAsUndefined, z.enum(['true', 'false']).default('false'));

const schema = z.object({
    PLUGGY_DRIVER: z.preprocess(blankAsUndefined, z.enum(['live', 'mock']).optional()),
    PLUGGY_BASE_URL: z.preprocess(blankAsUndefined, z.string().trim().url().default(DEFAULT_BASE_URL)),
    PLUGGY_HTTP_TIMEOUT_MS: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(DEFAULT_TIMEOUT_MS)),
    PLUGGY_AUTH_PATH: apiPath(DEFAULT_AUTH_PATH),
    PLUGGY_ITEM_PATH: apiPath(DEFAULT_ITEM_PATH),
    PLUGGY_CONNECT_TOKEN_PATH: apiPath(DEFAULT_CONNECT_TOKEN_PATH),
    PLUGGY_CONNECTORS_PATH: apiPath(DEFAULT_CONNECTORS_PATH),
    PLUGGY_WEBHOOK_BASE_URL: z.preprocess(blankAsUndefined, httpsUrl.optional()),
    PLUGGY_ACCOUNTS_PATH: apiPath(DEFAULT_ACCOUNTS_PATH),
    PLUGGY_TRANSACTIONS_V2_PATH: apiPath(DEFAULT_TRANSACTIONS_V2_PATH),
    PLUGGY_TRANSACTIONS_LEGACY_PATH: apiPath(DEFAULT_TRANSACTIONS_LEGACY_PATH),
    PLUGGY_TRANSACTIONS_API: z.preprocess(blankAsUndefined, z.enum(['v2', 'legacy']).default('v2')),
    PLUGGY_SYNC_JOBS_PER_MINUTE: z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(DEFAULT_SYNC_JOBS_PER_MINUTE)),
    PLUGGY_SYNC_SPACING_MS: z.preprocess(blankAsUndefined, z.coerce.number().int().nonnegative().default(DEFAULT_SYNC_SPACING_MS)),
    PLUGGY_INITIAL_HISTORY_DAYS: z.preprocess(
        blankAsUndefined,
        z.coerce.number().int().positive().max(MAX_HISTORY_DAYS).default(DEFAULT_INITIAL_HISTORY_DAYS)
    ),
    PLUGGY_SHIFT_INSTALLMENT_DATES: flag,
    MOCK_PLUGGY_FORCE_401: flag,
    MOCK_PLUGGY_REVOKED_ITEMS: z.preprocess(blankAsUndefined, z.string().trim().optional())
});

export interface BankConnectionsSettings {
    /** Fora do local nunca é `mock`. */
    readonly PLUGGY_DRIVER: 'live' | 'mock';
    readonly PLUGGY_BASE_URL: string;
    readonly PLUGGY_HTTP_TIMEOUT_MS: number;
    readonly PLUGGY_AUTH_PATH: string;
    readonly PLUGGY_ITEM_PATH: string;
    readonly PLUGGY_CONNECT_TOKEN_PATH: string;
    readonly PLUGGY_CONNECTORS_PATH: string;
    /** URL pública da API, em https, que a Pluggy chama no `item/created`. Nula desliga o webhook e o fluxo fica só no `onSuccess`. */
    readonly PLUGGY_WEBHOOK_BASE_URL: string | null;
    readonly PLUGGY_ACCOUNTS_PATH: string;
    readonly PLUGGY_TRANSACTIONS_V2_PATH: string;
    readonly PLUGGY_TRANSACTIONS_LEGACY_PATH: string;
    readonly PLUGGY_TRANSACTIONS_API: 'v2' | 'legacy';
    readonly PLUGGY_SYNC_JOBS_PER_MINUTE: number;
    readonly PLUGGY_SYNC_SPACING_MS: number;
    readonly PLUGGY_INITIAL_HISTORY_DAYS: number;
    readonly PLUGGY_SHIFT_INSTALLMENT_DATES: boolean;
    /** Falso fora do local sem `PLUGGY_DRIVER=live`: as rotas respondem 503 `connections.provider_disabled`. */
    readonly PLUGGY_ENABLED: boolean;
    readonly MOCK_PLUGGY_FORCE_401: boolean;
    readonly MOCK_PLUGGY_REVOKED_ITEMS: readonly string[];
}

function revokedItemsOf(raw: string | undefined): string[] {
    return (raw ?? '')
        .split(',')
        .map((entry: string): string => entry.trim().toLowerCase())
        .filter((entry: string): boolean => entry.length > 0);
}

function syncSettingsOf(
    parsed: z.infer<typeof schema>
): Pick<
    BankConnectionsSettings,
    | 'PLUGGY_ACCOUNTS_PATH'
    | 'PLUGGY_TRANSACTIONS_V2_PATH'
    | 'PLUGGY_TRANSACTIONS_LEGACY_PATH'
    | 'PLUGGY_TRANSACTIONS_API'
    | 'PLUGGY_SYNC_JOBS_PER_MINUTE'
    | 'PLUGGY_SYNC_SPACING_MS'
    | 'PLUGGY_INITIAL_HISTORY_DAYS'
    | 'PLUGGY_SHIFT_INSTALLMENT_DATES'
> {
    return {
        PLUGGY_ACCOUNTS_PATH: parsed.PLUGGY_ACCOUNTS_PATH,
        PLUGGY_TRANSACTIONS_V2_PATH: parsed.PLUGGY_TRANSACTIONS_V2_PATH,
        PLUGGY_TRANSACTIONS_LEGACY_PATH: parsed.PLUGGY_TRANSACTIONS_LEGACY_PATH,
        PLUGGY_TRANSACTIONS_API: parsed.PLUGGY_TRANSACTIONS_API,
        PLUGGY_SYNC_JOBS_PER_MINUTE: parsed.PLUGGY_SYNC_JOBS_PER_MINUTE,
        PLUGGY_SYNC_SPACING_MS: parsed.PLUGGY_SYNC_SPACING_MS,
        PLUGGY_INITIAL_HISTORY_DAYS: parsed.PLUGGY_INITIAL_HISTORY_DAYS,
        PLUGGY_SHIFT_INSTALLMENT_DATES: parsed.PLUGGY_SHIFT_INSTALLMENT_DATES === 'true'
    };
}

export function parseBankConnectionsConfig(env: NodeJS.ProcessEnv): BankConnectionsSettings {
    const parsed: z.infer<typeof schema> = schema.parse(env);
    const isLocal: boolean = env['IS_LOCAL'] === 'true';
    return {
        PLUGGY_DRIVER: isLocal ? (parsed.PLUGGY_DRIVER ?? 'mock') : 'live',
        PLUGGY_ENABLED: isLocal || parsed.PLUGGY_DRIVER === 'live',
        PLUGGY_BASE_URL: stripTrailing(parsed.PLUGGY_BASE_URL, '/'),
        PLUGGY_HTTP_TIMEOUT_MS: parsed.PLUGGY_HTTP_TIMEOUT_MS,
        PLUGGY_AUTH_PATH: parsed.PLUGGY_AUTH_PATH,
        PLUGGY_ITEM_PATH: parsed.PLUGGY_ITEM_PATH,
        PLUGGY_CONNECT_TOKEN_PATH: parsed.PLUGGY_CONNECT_TOKEN_PATH,
        PLUGGY_CONNECTORS_PATH: parsed.PLUGGY_CONNECTORS_PATH,
        PLUGGY_WEBHOOK_BASE_URL: parsed.PLUGGY_WEBHOOK_BASE_URL === undefined ? null : stripTrailing(parsed.PLUGGY_WEBHOOK_BASE_URL, '/'),
        ...syncSettingsOf(parsed),
        MOCK_PLUGGY_FORCE_401: parsed.MOCK_PLUGGY_FORCE_401 === 'true',
        MOCK_PLUGGY_REVOKED_ITEMS: revokedItemsOf(parsed.MOCK_PLUGGY_REVOKED_ITEMS)
    };
}

export const bankConnectionsConfig = registerAs('bankConnections', (): BankConnectionsSettings => parseBankConnectionsConfig(process.env));

import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { isLocalSchema } from '../../../shared/config/environment.schema';

const MIB: number = 1024 * 1024;
const DEFAULT_MAX_MESSAGE_BYTES: number = 15 * MIB;
const DEFAULT_DAILY_LIMIT: number = 20;
const DEFAULT_MAX_ATTACHMENTS: number = 5;
const DEFAULT_MAX_ATTACHMENT_BYTES: number = 5 * MIB;
const DEFAULT_RETENTION_DAYS: number = 7;
const MIN_SECRET_LENGTH: number = 32;

export const LOCAL_INBOX_DOMAIN: string = 'inbox.vera.localhost';
export const LOCAL_INBOX_SIGNING_SECRET: string = 'vera-dev-inbox-signing-secret-do-not-use';

function blankAsUndefined(value: unknown): unknown {
    return typeof value === 'string' && value.trim().length === 0 ? undefined : value;
}

function positiveInt(defaultValue: number): z.ZodEffects<z.ZodDefault<z.ZodNumber>, number, unknown> {
    return z.preprocess(blankAsUndefined, z.coerce.number().int().positive().default(defaultValue));
}

const schema = z.object({
    IS_LOCAL: isLocalSchema,
    INBOX_EMAIL_DOMAIN: z.preprocess(
        blankAsUndefined,
        z
            .string()
            .trim()
            .toLowerCase()
            .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)
            .optional()
    ),
    INBOX_SIGNING_SECRET: z.preprocess(blankAsUndefined, z.string().trim().min(MIN_SECRET_LENGTH).optional()),
    INBOX_MAX_MESSAGE_BYTES: positiveInt(DEFAULT_MAX_MESSAGE_BYTES),
    INBOX_DAILY_LIMIT: positiveInt(DEFAULT_DAILY_LIMIT),
    INBOX_MAX_ATTACHMENTS: positiveInt(DEFAULT_MAX_ATTACHMENTS),
    INBOX_MAX_ATTACHMENT_BYTES: positiveInt(DEFAULT_MAX_ATTACHMENT_BYTES),
    INBOX_RETENTION_DAYS: positiveInt(DEFAULT_RETENTION_DAYS)
});

export interface SpendingInboxSettings {
    /** Domínio do endereço; nulo fora do local quando não configurado. */
    readonly INBOX_EMAIL_DOMAIN: string | null;
    /** Segredo compartilhado com o Worker de e-mail; nulo deixa as rotas de recebimento em 503. */
    readonly INBOX_SIGNING_SECRET: string | null;
    readonly INBOX_MAX_MESSAGE_BYTES: number;
    readonly INBOX_DAILY_LIMIT: number;
    readonly INBOX_MAX_ATTACHMENTS: number;
    readonly INBOX_MAX_ATTACHMENT_BYTES: number;
    readonly INBOX_RETENTION_DAYS: number;
}

export function parseSpendingInboxConfig(env: NodeJS.ProcessEnv): SpendingInboxSettings {
    const parsed: z.infer<typeof schema> = schema.parse(env);
    const secret: string | null = parsed.INBOX_SIGNING_SECRET ?? (parsed.IS_LOCAL ? LOCAL_INBOX_SIGNING_SECRET : null);
    if (!parsed.IS_LOCAL && secret === LOCAL_INBOX_SIGNING_SECRET) {
        throw new Error('INBOX_SIGNING_SECRET com valor de desenvolvimento fora do ambiente local');
    }
    return {
        INBOX_EMAIL_DOMAIN: parsed.INBOX_EMAIL_DOMAIN ?? (parsed.IS_LOCAL ? LOCAL_INBOX_DOMAIN : null),
        INBOX_SIGNING_SECRET: secret,
        INBOX_MAX_MESSAGE_BYTES: parsed.INBOX_MAX_MESSAGE_BYTES,
        INBOX_DAILY_LIMIT: parsed.INBOX_DAILY_LIMIT,
        INBOX_MAX_ATTACHMENTS: parsed.INBOX_MAX_ATTACHMENTS,
        INBOX_MAX_ATTACHMENT_BYTES: parsed.INBOX_MAX_ATTACHMENT_BYTES,
        INBOX_RETENTION_DAYS: parsed.INBOX_RETENTION_DAYS
    };
}

export const spendingInboxConfig = registerAs('spendingInbox', (): SpendingInboxSettings => parseSpendingInboxConfig(process.env));

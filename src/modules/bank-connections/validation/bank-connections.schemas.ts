import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CONNECTION_STATUSES, CREDENTIAL_STATUSES, LEGACY_SYNC_TRIGGERS, SYNC_TRIGGERS } from '../domain/bank-connections.types';

export const purgeQuerySchema = z.object({
    purgeTransactions: z
        .enum(['true', 'false'])
        .default('false')
        .describe(
            '`true` also soft deletes the accounts that came from the connection and their transactions. Default `false` keeps the history'
        )
});

export class PurgeQueryDto extends createZodDto(purgeQuerySchema) {}

export const connectionIdParamsSchema = z.object({
    id: z.string().uuid().describe('Bank connection id')
});

export class ConnectionIdParamsDto extends createZodDto(connectionIdParamsSchema) {}

export const credentialsViewSchema = z.object({
    configured: z.boolean().describe('Kept for compatibility with older clients; always false'),
    clientIdHint: z.string().nullable().describe('Always null'),
    status: z.nativeEnum(CREDENTIAL_STATUSES).nullable().describe('Always null'),
    lastVerifiedAt: z.string().datetime().nullable().describe('Always null'),
    updatedAt: z.string().datetime().nullable().describe('Always null')
});

const linkedAccountSchema = z.object({
    accountId: z.string().uuid().describe('Financial account id'),
    name: z.string().describe('Account name'),
    kind: z.string().describe('Account kind: checking, savings, credit_card or other'),
    numberLast4: z.string().nullable().describe('Last 4 digits of the account number')
});

const lastRunSchema = z.object({
    trigger: z.string().describe('What started the run: initial, daily or manual'),
    status: z.string().describe('running, succeeded, partial or failed'),
    startedAt: z.string().datetime().describe('Start of the run'),
    finishedAt: z.string().datetime().nullable().describe('End of the run, null while running'),
    inserted: z.number().int().describe('Transactions inserted by the run'),
    failureCode: z.string().nullable().describe('Neutral failure code when the run did not succeed')
});

export const connectionViewSchema = z.object({
    id: z.string().uuid().describe('Bank connection id'),
    itemIdHint: z.string().describe('First and last 4 characters of the external connection id'),
    connectorName: z.string().nullable().describe('Name of the bank institution'),
    institutionLogoUrl: z
        .string()
        .max(800)
        .startsWith('/spending/institution-logos/')
        .nullable()
        .describe(
            'API-relative path of the bank logo, served and cached by the API (the browser never loads a third-party image); null when unknown, the client falls back to initials'
        ),
    status: z
        .enum([CONNECTION_STATUSES.active, CONNECTION_STATUSES.needsAttention, CONNECTION_STATUSES.revoked, CONNECTION_STATUSES.paused])
        .describe('Connection status'),
    statusReason: z
        .string()
        .nullable()
        .describe(
            'Why the status is not active: login_error, outdated, waiting_user_input, waiting_user_action, item_not_found or item_owner_mismatch'
        ),
    consentExpiresAt: z.string().datetime().nullable().describe('When the bank consent expires'),
    lastSyncAt: z.string().datetime().nullable().describe('Last synchronization attempt'),
    lastSuccessAt: z.string().datetime().nullable().describe('Last successful synchronization'),
    syncing: z.boolean().describe('Whether a synchronization is running'),
    accounts: z.array(linkedAccountSchema).describe('Financial accounts linked to the connection'),
    lastRun: lastRunSchema.nullable().describe('Most recent synchronization run')
});

export const connectionsOverviewSchema = z.object({
    credentials: credentialsViewSchema,
    connections: z.array(connectionViewSchema).describe('Active bank connections, oldest first')
});

const syncPayloadTriggerSchema = z.enum([
    SYNC_TRIGGERS.initial,
    SYNC_TRIGGERS.daily,
    SYNC_TRIGGERS.manual,
    LEGACY_SYNC_TRIGGERS.credentialsRotated
]);

export const syncRequestedPayloadSchema = z.object({
    connectionId: z.string().uuid(),
    companyId: z.string().uuid(),
    trigger: syncPayloadTriggerSchema
});

export type SyncRequestedBody = z.infer<typeof syncRequestedPayloadSchema>;

export const syncQueuedSchema = z.object({
    queued: z.literal(true).describe('The synchronization was queued. Poll `GET /spending/connections` while `syncing` is true')
});

export const syncAllQueuedSchema = z.object({
    queued: z.number().int().nonnegative().describe('How many connections were queued. Connections already syncing are left out')
});

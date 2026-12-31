import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
    CONNECTION_STATUSES,
    CREDENTIAL_STATUSES,
    INSTITUTION_AVAILABILITIES,
    LEGACY_SYNC_TRIGGERS,
    MALVO_WEBHOOK_EVENTS,
    SYNC_TRIGGERS
} from '../domain/bank-connections.types';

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
    trigger: z.string().describe('What started the run: initial, daily, manual or webhook'),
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
        .enum([
            CONNECTION_STATUSES.awaitingAuthorization,
            CONNECTION_STATUSES.active,
            CONNECTION_STATUSES.needsAttention,
            CONNECTION_STATUSES.revoked,
            CONNECTION_STATUSES.paused,
            CONNECTION_STATUSES.expired
        ])
        .describe('Connection status'),
    statusReason: z
        .string()
        .nullable()
        .describe(
            'Why the status is not active: login_error, outdated, waiting_user_input, waiting_user_action, item_not_found, item_owner_mismatch or authorization_expired'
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

export const institutionViewSchema = z.object({
    id: z.number().int().positive().describe('Institution identifier'),
    name: z.string().describe('Institution display name'),
    logoUrl: z
        .string()
        .max(800)
        .startsWith('/spending/institution-logos/')
        .nullable()
        .describe('API-relative path of the institution logo served and cached by the API; null when unavailable'),
    availability: z
        .enum([INSTITUTION_AVAILABILITIES.online, INSTITUTION_AVAILABILITIES.unstable, INSTITUTION_AVAILABILITIES.offline])
        .describe('Operational availability of the institution: online, unstable or offline')
});

export const institutionsListSchema = z.object({
    institutions: z.array(institutionViewSchema).describe('Brazilian personal banks available to connect, sorted by name')
});

export const startConnectionSchema = z.object({
    connectorId: z.number().int().positive().describe('Identifier of the bank institution selected from the institutions list'),
    cpf: z.string().trim().min(1).max(32).describe('Brazilian taxpayer ID (CPF), with or without punctuation; never stored or logged')
});

export class StartConnectionDto extends createZodDto(startConnectionSchema) {}

export const connectionAuthorizationResponseSchema = z.object({
    connection: connectionViewSchema.describe('Created or updated bank connection'),
    authorizationUrl: z
        .string()
        .url()
        .nullable()
        .describe('Single-use bank authorization URL to redirect the user to; null when no external redirect is needed')
});

export const connectionCheckResponseSchema = z.object({
    connection: connectionViewSchema.describe('Current state of the bank connection after checking the authorization')
});

export const authorizationCheckPayloadSchema = z.object({
    connectionId: z.string().uuid(),
    companyId: z.string().uuid(),
    authorizationRequestedAt: z.string().datetime(),
    stepMinutes: z.number().int().positive(),
    final: z.boolean()
});

export type AuthorizationCheckBody = z.infer<typeof authorizationCheckPayloadSchema>;

export const itemDeletionPayloadSchema = z.object({
    pendingId: z.string().uuid()
});

export type ItemDeletionJobBody = z.infer<typeof itemDeletionPayloadSchema>;

const syncPayloadTriggerSchema = z.enum([
    SYNC_TRIGGERS.initial,
    SYNC_TRIGGERS.daily,
    SYNC_TRIGGERS.manual,
    SYNC_TRIGGERS.webhook,
    LEGACY_SYNC_TRIGGERS.credentialsRotated
]);

export const syncRequestedPayloadSchema = z.object({
    connectionId: z.string().uuid(),
    companyId: z.string().uuid(),
    trigger: syncPayloadTriggerSchema
});

export type SyncRequestedBody = z.infer<typeof syncRequestedPayloadSchema>;

export const malvoWebhookBodySchema = z.object({
    event: z.string().trim().min(1).max(120),
    eventId: z.string().trim().min(1).max(200),
    itemId: z.string().trim().min(1).max(200).optional()
});

export type MalvoWebhookBody = z.infer<typeof malvoWebhookBodySchema>;

export const malvoWebhookEventSchema = z.enum([
    MALVO_WEBHOOK_EVENTS.itemCreated,
    MALVO_WEBHOOK_EVENTS.itemUpdated,
    MALVO_WEBHOOK_EVENTS.itemError,
    MALVO_WEBHOOK_EVENTS.itemDeleted
]);

export const malvoWebhookJobPayloadSchema = z.object({
    event: malvoWebhookEventSchema,
    eventId: z.string().trim().min(1).max(200),
    itemId: z.string().trim().min(1).max(200)
});

export type MalvoWebhookJobBody = z.infer<typeof malvoWebhookJobPayloadSchema>;

export const syncQueuedSchema = z.object({
    queued: z.literal(true).describe('The synchronization was queued. Poll `GET /spending/connections` while `syncing` is true')
});

export const syncAllQueuedSchema = z.object({
    queued: z.number().int().nonnegative().describe('How many connections were queued. Connections already syncing are left out')
});

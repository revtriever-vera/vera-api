import { Selectable, Updateable } from 'kysely';
import {
    BankConnectionAccounts,
    BankConnections,
    BankPendingItemDeletions,
    BankSyncRuns
} from '../../../core/database/generated/database.types';

export type BankConnection = Selectable<BankConnections>;
export type BankConnectionAccount = Selectable<BankConnectionAccounts>;
export type BankPendingItemDeletion = Selectable<BankPendingItemDeletions>;
export type BankSyncRun = Selectable<BankSyncRuns>;

export const MALVO_PROVIDER: string = 'malvo';
export const MALVO_WEBHOOK_PATH: string = 'webhooks/malvo';
export const CONNECTION_LIST_LIMIT: number = 100;
export const HINT_EDGE_LENGTH: number = 4;
export const SYNC_ATTEMPTS: number = 5;
export const SYNC_BACKOFF_MS: number = 60_000;
export const ITEM_DELETION_ATTEMPTS: number = 5;
export const ITEM_DELETION_BACKOFF_MS: number = 60_000;
export const ACCOUNT_DELETION_ENQUEUE_DELAY_MS: number = 1500;
export const PENDING_DELETION_BATCH: number = 100;
export const WEBHOOK_EVENT_ATTEMPTS: number = 5;
export const WEBHOOK_EVENT_BACKOFF_MS: number = 30_000;
export const AUTHORIZATION_CHECK_MINUTES: readonly number[] = [2, 10, 30, 60];
export const AUTHORIZATION_TIMEOUT_MINUTES: number = 60;
export const AUTHORIZATION_TIMEOUT_MS: number = AUTHORIZATION_TIMEOUT_MINUTES * 60_000;
export const AUTHORIZATION_SAFETY_NET_HOURS: number = 24;
export const AUTHORIZATION_SAFETY_NET_MS: number = AUTHORIZATION_SAFETY_NET_HOURS * 60 * 60_000;
export const AUTHORIZATION_CHECK_ATTEMPTS: number = 3;
export const AUTHORIZATION_CHECK_BACKOFF_MS: number = 30_000;
export const AWAITING_CONNECTION_UNIQUE_CONSTRAINT: string = 'BankConnections_companyId_provider_connectorId_awaiting_unique';
export const ITEM_IN_PROGRESS_RETRY_SECONDS: number = 180;
export const KEPT_SYNC_RUNS: number = 30;
export const RECENT_RUN_MINUTES: number = 15;
export const STALE_RUN_MINUTES: number = 45;
export const MAX_TRANSACTION_PAGES: number = 200;
export const PRUNE_BATCH: number = 100;

export const CREDENTIAL_STATUSES = {
    valid: 'valid',
    invalid: 'invalid'
} as const;

export type CredentialStatus = (typeof CREDENTIAL_STATUSES)[keyof typeof CREDENTIAL_STATUSES];

export const CONNECTION_STATUSES = {
    awaitingAuthorization: 'awaiting_authorization',
    active: 'active',
    needsAttention: 'needs_attention',
    revoked: 'revoked',
    paused: 'paused',
    expired: 'expired',
    disconnected: 'disconnected'
} as const;

export type ConnectionStatus = (typeof CONNECTION_STATUSES)[keyof typeof CONNECTION_STATUSES];

export const SYNCABLE_CONNECTION_STATUSES: readonly ConnectionStatus[] = [CONNECTION_STATUSES.active, CONNECTION_STATUSES.needsAttention];

export const REAUTHORIZABLE_DB_STATUSES: readonly ConnectionStatus[] = [
    CONNECTION_STATUSES.awaitingAuthorization,
    CONNECTION_STATUSES.active,
    CONNECTION_STATUSES.needsAttention,
    CONNECTION_STATUSES.paused,
    CONNECTION_STATUSES.expired
];

export const STATUS_REASONS = {
    loginError: 'login_error',
    outdated: 'outdated',
    waitingUserInput: 'waiting_user_input',
    waitingUserAction: 'waiting_user_action',
    itemNotFound: 'item_not_found',
    itemOwnerMismatch: 'item_owner_mismatch',
    authorizationExpired: 'authorization_expired'
} as const;

export type StatusReason = (typeof STATUS_REASONS)[keyof typeof STATUS_REASONS];

export const INSTITUTION_AVAILABILITIES = {
    online: 'online',
    unstable: 'unstable',
    offline: 'offline'
} as const;

export type InstitutionAvailability = (typeof INSTITUTION_AVAILABILITIES)[keyof typeof INSTITUTION_AVAILABILITIES];

export const SYNC_TRIGGERS = {
    initial: 'initial',
    daily: 'daily',
    manual: 'manual',
    webhook: 'webhook'
} as const;

export type SyncTrigger = (typeof SYNC_TRIGGERS)[keyof typeof SYNC_TRIGGERS];

export const MALVO_WEBHOOK_EVENTS = {
    itemCreated: 'item/created',
    itemUpdated: 'item/updated',
    itemError: 'item/error',
    itemDeleted: 'item/deleted'
} as const;

export type MalvoWebhookEvent = (typeof MALVO_WEBHOOK_EVENTS)[keyof typeof MALVO_WEBHOOK_EVENTS];

export interface MalvoWebhookPayload {
    readonly event: MalvoWebhookEvent;
    readonly eventId: string;
    readonly itemId: string;
}

export const PENDING_DELETION_REASONS = {
    disconnected: 'disconnected',
    accountDeleted: 'account_deleted',
    expired: 'expired',
    orphan: 'orphan'
} as const;

export type PendingDeletionReason = (typeof PENDING_DELETION_REASONS)[keyof typeof PENDING_DELETION_REASONS];

export interface NewPendingItemDeletion {
    readonly connectionId: string;
    readonly externalItemId: string;
    readonly reason: PendingDeletionReason;
    readonly expectedAuthorizationRequestedAt: Date | null;
}

export interface ItemDeletionPayload {
    readonly pendingId: string;
}

export const LEGACY_SYNC_TRIGGERS = {
    credentialsRotated: 'credentials_rotated'
} as const;

export const SYNC_RUN_STATUSES = {
    running: 'running',
    succeeded: 'succeeded',
    partial: 'partial',
    failed: 'failed'
} as const;

export const SYNC_FAILURE_CODES = {
    providerAuthFailed: 'provider_auth_failed',
    itemNotFound: 'item_not_found',
    itemOwnerMismatch: 'item_owner_mismatch',
    itemInProgress: 'item_in_progress',
    providerUnavailable: 'provider_unavailable',
    rateLimited: 'rate_limited',
    accountFailed: 'account_failed',
    interrupted: 'interrupted',
    unexpected: 'unexpected'
} as const;

export type SyncFailureCode = (typeof SYNC_FAILURE_CODES)[keyof typeof SYNC_FAILURE_CODES];

export type SyncRunStatus = (typeof SYNC_RUN_STATUSES)[keyof typeof SYNC_RUN_STATUSES];

export interface SyncCounts {
    readonly accounts: number;
    readonly fetched: number;
    readonly inserted: number;
    readonly updated: number;
    readonly duplicates: number;
    readonly skippedPending: number;
}

export const EMPTY_SYNC_COUNTS: SyncCounts = { accounts: 0, fetched: 0, inserted: 0, updated: 0, duplicates: 0, skippedPending: 0 };

export interface SyncRequestedPayload {
    readonly connectionId: string;
    readonly companyId: string;
    readonly trigger: SyncTrigger;
}

export interface AuthorizationCheckPayload {
    readonly connectionId: string;
    readonly companyId: string;
    readonly authorizationRequestedAt: string;
    readonly stepMinutes: number;
    readonly final: boolean;
}

export interface InstitutionView {
    readonly id: number;
    readonly name: string;
    readonly logoUrl: string | null;
    readonly availability: InstitutionAvailability;
}

export interface InstitutionsList {
    readonly institutions: readonly InstitutionView[];
}

export interface ConnectionAuthorizationResult {
    readonly connection: ConnectionView;
    readonly authorizationUrl: string | null;
}

export interface NewAwaitingConnection {
    readonly id: string;
    readonly connectorId: number;
    readonly connectorName: string;
    readonly institutionLogoUrl: string | null;
    readonly authorizationRequestedAt: Date;
}

export interface StaleAwaitingConnection {
    readonly id: string;
    readonly companyId: string;
    readonly authorizationRequestedAt: Date;
}

export interface CredentialsView {
    readonly configured: boolean;
    readonly clientIdHint: string | null;
    readonly status: CredentialStatus | null;
    readonly lastVerifiedAt: string | null;
    readonly updatedAt: string | null;
}

export interface LinkedAccountView {
    readonly accountId: string;
    readonly name: string;
    readonly kind: string;
    readonly numberLast4: string | null;
}

export interface LastRunView {
    readonly trigger: string;
    readonly status: string;
    readonly startedAt: string;
    readonly finishedAt: string | null;
    readonly inserted: number;
    readonly failureCode: string | null;
}

export interface ConnectionView {
    readonly id: string;
    readonly itemIdHint: string;
    readonly connectorName: string | null;
    readonly institutionLogoUrl: string | null;
    readonly status: ConnectionStatus;
    readonly statusReason: string | null;
    readonly consentExpiresAt: string | null;
    readonly lastSyncAt: string | null;
    readonly lastSuccessAt: string | null;
    readonly syncing: boolean;
    readonly accounts: readonly LinkedAccountView[];
    readonly lastRun: LastRunView | null;
}

export interface ConnectionIdentity {
    readonly id: string;
    readonly companyId: string;
    readonly provider: string;
}

export type ConnectionStatePatch = Pick<
    Updateable<BankConnections>,
    | 'externalItemId'
    | 'status'
    | 'statusReason'
    | 'providerStatus'
    | 'connectorName'
    | 'institutionLogoUrl'
    | 'consentExpiresAt'
    | 'authorizationRequestedAt'
>;

export interface StatusCount {
    readonly status: string;
    readonly total: number;
}

export interface ConnectionDetails {
    readonly connection: BankConnection;
    readonly links: readonly BankConnectionAccount[];
    readonly lastRun: BankSyncRun | null;
}

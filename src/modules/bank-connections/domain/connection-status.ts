import {
    AUTHORIZATION_TIMEOUT_MS,
    BankConnection,
    CONNECTION_STATUSES,
    ConnectionStatus,
    STATUS_REASONS,
    StatusReason
} from './bank-connections.types';

export interface DerivedStatus {
    readonly status: ConnectionStatus;
    readonly statusReason: StatusReason | null;
}

export type AuthorizationOutcome = 'authorized' | 'failed' | 'awaiting';

const ACTIVE: DerivedStatus = { status: CONNECTION_STATUSES.active, statusReason: null };

export const IN_PROGRESS_ITEM_STATUSES: ReadonlySet<string> = new Set<string>(['CREATING', 'UPDATING', 'LOGIN_IN_PROGRESS']);

const DATA_COLLECTION_EXECUTION_STATUSES: ReadonlySet<string> = new Set<string>([
    'ACCOUNTS_IN_PROGRESS',
    'CREDITCARDS_IN_PROGRESS',
    'TRANSACTIONS_IN_PROGRESS',
    'INVESTMENT_TRANSACTIONS_IN_PROGRESS',
    'PAYMENT_DATA_IN_PROGRESS',
    'IDENTITY_IN_PROGRESS',
    'MERGING'
]);

const FAILED_AUTHORIZATION_ITEM_STATUSES: ReadonlySet<string> = new Set<string>(['LOGIN_ERROR', 'OUTDATED']);

const RENEWABLE_CONNECTION_STATUSES: ReadonlySet<string> = new Set<string>([
    CONNECTION_STATUSES.needsAttention,
    CONNECTION_STATUSES.expired,
    CONNECTION_STATUSES.awaitingAuthorization
]);

const ATTENTION_BY_ITEM_STATUS: ReadonlyMap<string, DerivedStatus> = new Map<string, DerivedStatus>([
    ['LOGIN_ERROR', { status: CONNECTION_STATUSES.needsAttention, statusReason: STATUS_REASONS.loginError }],
    ['OUTDATED', { status: CONNECTION_STATUSES.needsAttention, statusReason: STATUS_REASONS.outdated }],
    ['WAITING_USER_INPUT', { status: CONNECTION_STATUSES.needsAttention, statusReason: STATUS_REASONS.waitingUserInput }],
    ['WAITING_USER_ACTION', { status: CONNECTION_STATUSES.needsAttention, statusReason: STATUS_REASONS.waitingUserAction }]
]);

export const REVOKED: DerivedStatus = { status: CONNECTION_STATUSES.revoked, statusReason: STATUS_REASONS.itemNotFound };
export const OWNER_MISMATCH_REVOKED: DerivedStatus = {
    status: CONNECTION_STATUSES.revoked,
    statusReason: STATUS_REASONS.itemOwnerMismatch
};
export const EXPIRED: DerivedStatus = {
    status: CONNECTION_STATUSES.expired,
    statusReason: STATUS_REASONS.authorizationExpired
};

export function isInProgressItemStatus(itemStatus: string): boolean {
    return IN_PROGRESS_ITEM_STATUSES.has(itemStatus);
}

export function canAdvanceSyncWatermark(itemStatus: string, executionStatus: string | null): boolean {
    return itemStatus === 'UPDATED' && executionStatus === 'SUCCESS';
}

export function statusOfItem(itemStatus: string): DerivedStatus {
    return ATTENTION_BY_ITEM_STATUS.get(itemStatus) ?? ACTIVE;
}

export function authorizationOutcomeOf(
    itemStatus: string,
    executionStatus: string | null = null,
    finalCheck: boolean = false
): AuthorizationOutcome {
    if (itemStatus === 'UPDATED') {
        return 'authorized';
    }
    if (finalCheck && itemStatus === 'UPDATING' && executionStatus !== null && DATA_COLLECTION_EXECUTION_STATUSES.has(executionStatus)) {
        return 'authorized';
    }
    return FAILED_AUTHORIZATION_ITEM_STATUSES.has(itemStatus) ? 'failed' : 'awaiting';
}

export function sameExternalItemId(left: string, right: string): boolean {
    return left.toLowerCase() === right.toLowerCase();
}

export function matchesExternalItem(connection: BankConnection | null, itemId: string): connection is BankConnection {
    const externalItemId: string | null = connection?.externalItemId ?? null;
    return externalItemId !== null && sameExternalItemId(externalItemId, itemId);
}

export function sameTimestamp(left: Date | null, right: Date | null): boolean {
    if (left === null || right === null) {
        return left === right;
    }
    return left.getTime() === right.getTime();
}

export function nextAuthorizationRequestedAt(previous: Date | null, now: Date = new Date()): Date {
    if (previous === null || now.getTime() > previous.getTime()) {
        return new Date(now);
    }
    return new Date(previous.getTime() + 1);
}

export function isAuthorizationExpired(
    connection: Pick<BankConnection, 'status' | 'authorizationRequestedAt' | 'createdAt'>,
    now: Date = new Date()
): boolean {
    if (connection.status !== CONNECTION_STATUSES.awaitingAuthorization) {
        return false;
    }
    const requestedAt: Date = connection.authorizationRequestedAt ?? connection.createdAt;
    return now.getTime() - requestedAt.getTime() > AUTHORIZATION_TIMEOUT_MS;
}

export function isConsentExpired(consentExpiresAt: Date | null, now: Date = new Date()): boolean {
    return consentExpiresAt !== null && consentExpiresAt.getTime() <= now.getTime();
}

export function needsReauthorization(connection: Pick<BankConnection, 'status' | 'consentExpiresAt'>, now: Date = new Date()): boolean {
    return RENEWABLE_CONNECTION_STATUSES.has(connection.status) || isConsentExpired(connection.consentExpiresAt, now);
}

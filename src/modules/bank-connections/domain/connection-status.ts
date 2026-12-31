import { CONNECTION_STATUSES, ConnectionStatus, STATUS_REASONS, StatusReason } from './bank-connections.types';

export interface DerivedStatus {
    readonly status: ConnectionStatus;
    readonly statusReason: StatusReason | null;
}

const ACTIVE: DerivedStatus = { status: CONNECTION_STATUSES.active, statusReason: null };

export const IN_PROGRESS_ITEM_STATUSES: ReadonlySet<string> = new Set<string>(['CREATING', 'UPDATING', 'LOGIN_IN_PROGRESS']);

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

export function isInProgressItemStatus(itemStatus: string): boolean {
    return IN_PROGRESS_ITEM_STATUSES.has(itemStatus);
}

export function canAdvanceSyncWatermark(itemStatus: string, executionStatus: string | null): boolean {
    return itemStatus === 'UPDATED' && (executionStatus === null || executionStatus === 'SUCCESS');
}

export function statusOfItem(itemStatus: string): DerivedStatus {
    return ATTENTION_BY_ITEM_STATUS.get(itemStatus) ?? ACTIVE;
}

import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { MissingTenantContextError } from '../../../core/database/database.errors';
import { PublishOptions, QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { DateUtil } from '../../../shared/utils/date.util';
import {
    ConnectionIdentity,
    SYNC_ATTEMPTS,
    SYNC_BACKOFF_MS,
    SYNC_TRIGGERS,
    SyncRequestedPayload,
    SyncTrigger
} from '../domain/bank-connections.types';
import { BankConnectionsLogService } from './bank-connections-log.service';

const HOUR_STAMP_LENGTH: number = 10;
const MINUTE_STAMP_LENGTH: number = 12;
const MANUAL_BUCKET_MINUTES: number = 10;
const MINUTE_MS: number = 60_000;
const SAFE_JOB_ID_SEGMENT: RegExp = /^[A-Za-z0-9_-]{1,120}$/;
const HASH_PREFIX_LENGTH: number = 32;
const LOCK_RELEASE_DELAY_MS: number = 1000;

export function safeEventJobSegment(eventId: string): string {
    if (SAFE_JOB_ID_SEGMENT.test(eventId)) {
        return eventId;
    }
    return createHash('sha256').update(eventId).digest('hex').slice(0, HASH_PREFIX_LENGTH);
}

export function webhookEventJobId(eventId: string): string {
    return `bank-webhook-${safeEventJobSegment(eventId)}`;
}

function compactIso(at: Date, length: number): string {
    return at
        .toISOString()
        .replaceAll(/[-T:.Z]/g, '')
        .slice(0, length);
}

export function hourStampOf(at: Date): string {
    return compactIso(at, HOUR_STAMP_LENGTH);
}

export function manualStampOf(at: Date): string {
    const bucket: number = MANUAL_BUCKET_MINUTES * MINUTE_MS;
    return compactIso(new Date(Math.floor(at.getTime() / bucket) * bucket), MINUTE_STAMP_LENGTH);
}

function dayStampOf(at: Date): string {
    return DateUtil.todayInBrazil(at).replaceAll('-', '');
}

function stampOf(trigger: SyncTrigger, at: Date): string {
    if (trigger === SYNC_TRIGGERS.daily) {
        return dayStampOf(at);
    }
    return trigger === SYNC_TRIGGERS.manual ? manualStampOf(at) : hourStampOf(at);
}

export function syncJobId(connectionId: string, trigger: SyncTrigger, at: Date, attemptAt?: Date | null, eventId?: string | null): string {
    if (trigger === SYNC_TRIGGERS.webhook && eventId !== undefined && eventId !== null) {
        return `bank-sync-${connectionId}-${trigger}-${safeEventJobSegment(eventId)}`;
    }
    if (trigger === SYNC_TRIGGERS.initial && attemptAt !== undefined && attemptAt !== null) {
        return `bank-sync-${connectionId}-${trigger}-${String(attemptAt.getTime())}`;
    }
    return `bank-sync-${connectionId}-${trigger}-${stampOf(trigger, at)}`;
}

@Injectable()
export class BankSyncPublisherService {
    public constructor(
        private readonly publisher: QueuePublisherPort,
        private readonly context: AppContext,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async publishAll(connectionIds: readonly string[], trigger: SyncTrigger, attemptAt?: Date | null): Promise<number> {
        const companyId: string | undefined = this.context.getOrNull()?.companyId;
        if (companyId === undefined) {
            throw new MissingTenantContextError('BankConnections');
        }
        const now: Date = new Date();
        let published: number = 0;
        for (const connectionId of connectionIds) {
            const payload: SyncRequestedPayload = { connectionId, companyId, trigger };
            const sent: boolean = await this.publishOne(payload, {
                jobId: syncJobId(connectionId, trigger, now, attemptAt),
                ...(trigger === SYNC_TRIGGERS.initial ? { delayMs: LOCK_RELEASE_DELAY_MS } : {}),
                replaceExisting: trigger === SYNC_TRIGGERS.manual,
                retryFailed: trigger === SYNC_TRIGGERS.initial
            });
            published += sent ? 1 : 0;
        }
        return published;
    }

    public async publishDaily(connections: readonly ConnectionIdentity[], spacingMs: number): Promise<void> {
        const now: Date = new Date();
        for (const [index, connection] of connections.entries()) {
            const payload: SyncRequestedPayload = {
                connectionId: connection.id,
                companyId: connection.companyId,
                trigger: SYNC_TRIGGERS.daily
            };
            await this.publishOne(payload, {
                jobId: syncJobId(connection.id, SYNC_TRIGGERS.daily, now),
                delayMs: index * spacingMs
            });
        }
    }

    public async publishForWebhook(connectionId: string, companyId: string, eventId: string): Promise<boolean> {
        const payload: SyncRequestedPayload = { connectionId, companyId, trigger: SYNC_TRIGGERS.webhook };
        return this.publishOne(payload, {
            jobId: syncJobId(connectionId, SYNC_TRIGGERS.webhook, new Date(), null, eventId),
            delayMs: LOCK_RELEASE_DELAY_MS,
            replaceExisting: false
        });
    }

    private async publishOne(payload: SyncRequestedPayload, options: PublishOptions): Promise<boolean> {
        try {
            await this.publisher.publish(QUEUES.bankConnections, MESSAGE_TYPES.bankConnectionsSyncRequested, payload, {
                ...options,
                attempts: SYNC_ATTEMPTS,
                backoffDelayMs: SYNC_BACKOFF_MS
            });
            return true;
        } catch (error: unknown) {
            this.logs.syncPublishFailed(payload.connectionId, payload.trigger, error);
            return false;
        }
    }
}

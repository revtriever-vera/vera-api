import { ConfigType } from '@nestjs/config';
import { vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { ContextHolder } from '../../src/core/context/as-company.decorator';
import { DatabaseClient } from '../../src/core/database/database.client';
import { TransactionalContext } from '../../src/core/database/using-transaction.decorator';
import { LogService } from '../../src/core/observability/log.service';
import { MetricsService } from '../../src/core/observability/metrics.service';
import { PublishOptions, QueuePublisherPort } from '../../src/core/queue/queue.types';
import { RedisConnection } from '../../src/core/queue/redis.connection';
import { ConnectionsApplication } from '../../src/modules/bank-connections/application/connections.application';
import { MalvoWebhookApplication } from '../../src/modules/bank-connections/application/malvo-webhook.application';
import { bankConnectionsConfig } from '../../src/modules/bank-connections/config/bank-connections.config';
import { BankConnectionDomain } from '../../src/modules/bank-connections/domain/bank-connection.domain';
import {
    AWAITING_CONNECTION_UNIQUE_CONSTRAINT,
    BankConnection,
    BankConnectionAccount,
    BankPendingItemDeletion,
    BankSyncRun,
    ConnectionIdentity,
    MALVO_PROVIDER,
    NewAwaitingConnection,
    NewPendingItemDeletion,
    PENDING_DELETION_REASONS,
    REAUTHORIZABLE_DB_STATUSES,
    StaleAwaitingConnection
} from '../../src/modules/bank-connections/domain/bank-connections.types';
import { sameTimestamp } from '../../src/modules/bank-connections/domain/connection-status';
import { PendingItemDeletionDomain } from '../../src/modules/bank-connections/domain/pending-item-deletion.domain';
import { PluggyCredentialsDomain } from '../../src/modules/bank-connections/domain/pluggy-credentials.domain';
import { DisabledMalvoClientDriver } from '../../src/modules/bank-connections/drivers/disabled-malvo-client.driver';
import { MockMalvoClientDriver } from '../../src/modules/bank-connections/drivers/mock-malvo-client.driver';
import { ObservedMalvoClient } from '../../src/modules/bank-connections/drivers/observed-malvo-client';
import { MalvoClientPort } from '../../src/modules/bank-connections/ports/malvo-client.port';
import { AuthorizationCheckPublisherService } from '../../src/modules/bank-connections/services/authorization-check-publisher.service';
import { BankConnectionLockService } from '../../src/modules/bank-connections/services/bank-connection-lock.service';
import { BankConnectionsAccountEraser } from '../../src/modules/bank-connections/services/bank-connections-account.eraser';
import { BankConnectionsExporter } from '../../src/modules/bank-connections/services/bank-connections.exporter';
import { BankConnectionsLogService } from '../../src/modules/bank-connections/services/bank-connections-log.service';
import { BankConnectionsMetricsService } from '../../src/modules/bank-connections/services/bank-connections-metrics.service';
import { BankSyncPublisherService } from '../../src/modules/bank-connections/services/bank-sync-publisher.service';
import { ConnectionAuthorizationService } from '../../src/modules/bank-connections/services/connection-authorization.service';
import { ConnectionCheckService } from '../../src/modules/bank-connections/services/connection-check.service';
import { ConnectionViewService } from '../../src/modules/bank-connections/services/connection-view.service';
import { MalvoAuthenticatorService } from '../../src/modules/bank-connections/services/malvo-authenticator.service';
import { MalvoAvailabilityService } from '../../src/modules/bank-connections/services/malvo-availability.service';
import { MalvoInstitutionsService } from '../../src/modules/bank-connections/services/malvo-institutions.service';
import { MalvoItemDeletionService } from '../../src/modules/bank-connections/services/malvo-item-deletion.service';
import { MalvoWebhookVerifierService } from '../../src/modules/bank-connections/services/malvo-webhook-verifier.service';
import { MalvoWebhookService } from '../../src/modules/bank-connections/services/malvo-webhook.service';
import { PluggyCredentialsEraser } from '../../src/modules/bank-connections/services/pluggy-credentials.eraser';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { InstitutionLogoService } from '../../src/modules/transactions/services/institution-logo.service';
import { SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';
import { QueueName } from '../../src/shared/constants/queues.constants';

export const COMPANY_ID: string = '00000000-0000-4000-8000-0000000000c1';
export const CLIENT_ID: string = '3f9a1b2c-4d5e-4f60-8a9b-c2e1d3f4a5b6';
export const SENTINEL: string = 'vera-sentinel-0f3c9d2a-77aa-4b1e-9c11-0123456789ab';
export const WEBHOOK_SENTINEL: string = 'whsec_vera-sentinel-webhook-9988776655';
export const ITEM_NUBANK: string = '00000000-0000-4000-8000-00000000a001';
export const ITEM_ITAU: string = '00000000-0000-4000-8000-00000000a002';
export const ITEM_MISSING: string = '00000000-0000-4000-8000-00000000a404';
export const ITEM_LOGIN_ERROR: string = '00000000-0000-4000-8000-00000000a409';

let sequence: number = 0;

function nextId(): string {
    sequence += 1;
    return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
}

export class InMemoryCredentialsRepository {
    public rows: { id: string; companyId: string }[] = [];

    public seed(companyId: string = COMPANY_ID): void {
        this.rows = [...this.rows, { id: nextId(), companyId }];
    }

    public eraseAll(): Promise<number> {
        const erased: number = this.rows.length;
        this.rows = [];
        return Promise.resolve(erased);
    }
}

export interface ConnectionSeed {
    readonly id?: string;
    readonly companyId?: string;
    readonly provider?: string;
    readonly externalItemId: string | null;
    readonly connectorId?: number | null;
    readonly connectorName?: string | null;
    readonly institutionLogoUrl?: string | null;
    readonly status?: string;
    readonly statusReason?: string | null;
    readonly providerStatus?: string | null;
    readonly consentExpiresAt?: Date | null;
    readonly authorizationRequestedAt?: Date | null;
    readonly lastSuccessAt?: Date | null;
    readonly createdAt?: Date;
}

function matchesVersion(row: BankConnection, expectedVersion?: Date | null): boolean {
    if (expectedVersion === undefined) {
        return true;
    }
    if (row.authorizationRequestedAt === null || expectedVersion === null) {
        return row.authorizationRequestedAt === expectedVersion;
    }
    return row.authorizationRequestedAt.getTime() === expectedVersion.getTime();
}

function defaultRequestedAt(input: ConnectionSeed, status: string, createdAt: Date): Date | null {
    if (input.authorizationRequestedAt !== undefined) {
        return input.authorizationRequestedAt;
    }
    return status === 'awaiting_authorization' ? createdAt : null;
}

function isStaleAwaitingRow(row: BankConnection, cutoff: Date): boolean {
    if (row.provider !== MALVO_PROVIDER || row.status !== 'awaiting_authorization') {
        return false;
    }
    return (row.authorizationRequestedAt ?? row.createdAt).getTime() < cutoff.getTime();
}

function awaitingSeedOf(input: NewAwaitingConnection): ConnectionSeed {
    return {
        id: input.id,
        externalItemId: null,
        connectorId: input.connectorId,
        connectorName: input.connectorName,
        institutionLogoUrl: input.institutionLogoUrl,
        status: 'awaiting_authorization',
        statusReason: null,
        providerStatus: null,
        authorizationRequestedAt: input.authorizationRequestedAt
    };
}

function metadataOf(
    input: ConnectionSeed
): Pick<BankConnection, 'connectorId' | 'connectorName' | 'institutionLogoUrl' | 'providerStatus' | 'consentExpiresAt'> {
    return {
        connectorId: input.connectorId === undefined ? null : input.connectorId,
        connectorName: input.connectorName ?? 'Nubank',
        institutionLogoUrl:
            input.institutionLogoUrl === undefined ? 'https://logos.example/connectors/nubank.png' : input.institutionLogoUrl,
        providerStatus: input.providerStatus === undefined ? 'UPDATED' : input.providerStatus,
        consentExpiresAt: input.consentExpiresAt ?? null
    };
}

export class InMemoryConnectionsRepository {
    public rows: BankConnection[] = [];

    public seed(input: ConnectionSeed): BankConnection {
        const row: BankConnection = this.buildRow(input);
        this.rows = [...this.rows, row];
        return row;
    }

    public listAll(): Promise<BankConnection[]> {
        return Promise.resolve(this.activeMalvo().filter((row: BankConnection): boolean => row.companyId === COMPANY_ID));
    }

    public lockAllIncludingDeleted(): Promise<BankConnection[]> {
        return Promise.resolve(this.rows.filter((row: BankConnection): boolean => row.provider === MALVO_PROVIDER));
    }

    public findById(id: string): Promise<BankConnection | null> {
        return Promise.resolve(this.activeMalvo().find((row: BankConnection): boolean => row.id === id) ?? null);
    }

    public findByIdIncludingDeleted(id: string): Promise<BankConnection | null> {
        return Promise.resolve(this.rows.find((row: BankConnection): boolean => row.id === id && row.provider === MALVO_PROVIDER) ?? null);
    }

    public findByIdIncludingDeletedAcrossTenants(id: string): Promise<BankConnection | null> {
        return this.findByIdIncludingDeleted(id);
    }

    public countAll(): Promise<number> {
        return Promise.resolve(this.activeMalvo().length);
    }

    public hasAny(): Promise<boolean> {
        return Promise.resolve(this.rows.some((row: BankConnection): boolean => row.companyId === COMPANY_ID && row.deletedAt === null));
    }

    public countConnected(): Promise<number> {
        return Promise.resolve(
            this.activeMalvo().filter((row: BankConnection): boolean => row.status === 'active' || row.status === 'needs_attention').length
        );
    }

    public countAuthorized(now: Date = new Date()): Promise<number> {
        return Promise.resolve(
            this.activeMalvo().filter(
                (row: BankConnection): boolean =>
                    row.status === 'active' && (row.consentExpiresAt === null || row.consentExpiresAt.getTime() > now.getTime())
            ).length
        );
    }

    public findAwaitingByConnector(connectorId: number): Promise<BankConnection | null> {
        return Promise.resolve(
            this.activeMalvo().find(
                (row: BankConnection): boolean => row.connectorId === connectorId && row.status === 'awaiting_authorization'
            ) ?? null
        );
    }

    public listExpiredWithoutSuccessByConnector(connectorId: number): Promise<BankConnection[]> {
        return Promise.resolve(
            this.activeMalvo().filter(
                (row: BankConnection): boolean =>
                    row.companyId === COMPANY_ID &&
                    row.connectorId === connectorId &&
                    row.status === 'expired' &&
                    row.lastSuccessAt === null
            )
        );
    }

    public disconnectExpiredWithoutSuccess(ids: readonly string[], connectorId: number): Promise<BankConnection[]> {
        if (ids.length === 0) {
            return Promise.resolve([]);
        }
        const idSet: Set<string> = new Set<string>(ids);
        return Promise.resolve(
            this.mutate(
                (row: BankConnection): boolean =>
                    row.companyId === COMPANY_ID &&
                    idSet.has(row.id) &&
                    row.provider === MALVO_PROVIDER &&
                    row.connectorId === connectorId &&
                    row.status === 'expired' &&
                    row.lastSuccessAt === null,
                { status: 'disconnected', statusReason: null, deletedAt: new Date() }
            )
        );
    }

    public createAwaiting(input: NewAwaitingConnection): Promise<BankConnection> {
        const conflict: boolean = this.activeMalvo().some(
            (row: BankConnection): boolean => row.connectorId === input.connectorId && row.status === 'awaiting_authorization'
        );
        if (conflict) {
            return Promise.reject(
                Object.assign(new Error('unique violation'), { code: '23505', constraint: AWAITING_CONNECTION_UNIQUE_CONSTRAINT })
            );
        }
        return Promise.resolve(this.seed(awaitingSeedOf(input)));
    }

    public disconnectIfMatches(id: string, expectedStatus: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const changed: BankConnection[] = this.mutate(
            (row: BankConnection): boolean =>
                row.id === id && row.provider === MALVO_PROVIDER && row.status === expectedStatus && matchesVersion(row, expectedVersion),
            { status: 'disconnected', statusReason: null, deletedAt: new Date() }
        );
        return Promise.resolve(changed[0] ?? null);
    }

    public disconnectIfAwaitingWithoutItem(id: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const changed: BankConnection[] = this.mutate(
            (row: BankConnection): boolean =>
                row.id === id &&
                row.provider === MALVO_PROVIDER &&
                row.status === 'awaiting_authorization' &&
                row.externalItemId === null &&
                matchesVersion(row, expectedVersion),
            { status: 'disconnected', statusReason: null, deletedAt: new Date() }
        );
        return Promise.resolve(changed[0] ?? null);
    }

    public adoptItemIfAwaiting(id: string, state: Partial<BankConnection>, expectedVersion: Date | null): Promise<BankConnection | null> {
        const changed: BankConnection[] = this.mutate(
            (row: BankConnection): boolean =>
                row.id === id &&
                row.provider === MALVO_PROVIDER &&
                row.status === 'awaiting_authorization' &&
                row.externalItemId === null &&
                matchesVersion(row, expectedVersion),
            state
        );
        return Promise.resolve(changed[0] ?? null);
    }

    public expireIfAwaitingWithoutItem(id: string, expectedVersion: Date | null): Promise<BankConnection | null> {
        const changed: BankConnection[] = this.mutate(
            (row: BankConnection): boolean =>
                row.id === id &&
                row.provider === MALVO_PROVIDER &&
                row.status === 'awaiting_authorization' &&
                row.externalItemId === null &&
                matchesVersion(row, expectedVersion),
            { status: 'expired', statusReason: 'authorization_expired' }
        );
        return Promise.resolve(changed[0] ?? null);
    }
    public disconnectOne(id: string): Promise<BankConnection | null> {
        const changed: BankConnection[] = this.mutate((row: BankConnection): boolean => row.id === id && row.provider === MALVO_PROVIDER, {
            status: 'disconnected',
            statusReason: null,
            deletedAt: new Date()
        });
        return Promise.resolve(changed[0] ?? null);
    }

    public listSyncableAcrossTenants(): Promise<ConnectionIdentity[]> {
        return Promise.resolve(
            this.activeMalvo()
                .filter((row: BankConnection): boolean => row.status === 'active' || row.status === 'needs_attention')
                .map((row: BankConnection): ConnectionIdentity => ({ id: row.id, companyId: row.companyId, provider: row.provider }))
        );
    }

    public findIdentityAcrossTenants(id: string): Promise<ConnectionIdentity | null> {
        const row: BankConnection | undefined = this.rows.find(
            (candidate: BankConnection): boolean => candidate.deletedAt === null && candidate.id === id
        );
        return Promise.resolve(row === undefined ? null : { id: row.id, companyId: row.companyId, provider: row.provider });
    }

    public findIdentityWithDeletedAcrossTenants(id: string): Promise<ConnectionIdentity | null> {
        const row: BankConnection | undefined = this.rows.find((candidate: BankConnection): boolean => candidate.id === id);
        return Promise.resolve(row === undefined ? null : { id: row.id, companyId: row.companyId, provider: row.provider });
    }

    public findIdentitiesByExternalItemAcrossTenants(externalItemId: string): Promise<ConnectionIdentity[]> {
        return Promise.resolve(
            this.activeMalvo()
                .filter((row: BankConnection): boolean => row.externalItemId === externalItemId)
                .map((row: BankConnection): ConnectionIdentity => ({ id: row.id, companyId: row.companyId, provider: row.provider }))
        );
    }

    public listSyncable(): Promise<BankConnection[]> {
        return Promise.resolve(
            this.activeMalvo().filter((row: BankConnection): boolean => row.status === 'active' || row.status === 'needs_attention')
        );
    }

    public applyState(id: string, state: Partial<BankConnection>, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const conflict: Error | null = this.awaitingConflictFor(id, state);
        if (conflict !== null) {
            return Promise.reject(conflict);
        }
        return Promise.resolve(
            this.mutate(
                (row: BankConnection): boolean => row.id === id && row.provider === MALVO_PROVIDER && matchesVersion(row, expectedVersion),
                state
            )[0] ?? null
        );
    }

    public applyStateIfMatches(
        id: string,
        expectedStatus: string,
        expectedVersion: Date | null | undefined,
        state: Partial<BankConnection>
    ): Promise<BankConnection | null> {
        const conflict: Error | null = this.awaitingConflictFor(id, state);
        if (conflict !== null) {
            return Promise.reject(conflict);
        }
        return Promise.resolve(
            this.mutate(
                (row: BankConnection): boolean =>
                    row.id === id &&
                    row.provider === MALVO_PROVIDER &&
                    row.status === expectedStatus &&
                    matchesVersion(row, expectedVersion),
                state
            )[0] ?? null
        );
    }

    public applyReauthorizing(id: string, expectedVersion: Date | null, state: Partial<BankConnection>): Promise<BankConnection | null> {
        const conflict: Error | null = this.awaitingConflictFor(id, state);
        if (conflict !== null) {
            return Promise.reject(conflict);
        }
        return Promise.resolve(
            this.mutate(
                (row: BankConnection): boolean =>
                    row.id === id &&
                    row.provider === MALVO_PROVIDER &&
                    (REAUTHORIZABLE_DB_STATUSES as readonly string[]).includes(row.status) &&
                    matchesVersion(row, expectedVersion),
                state
            )[0] ?? null
        );
    }

    public recordSync(id: string, at: Date, succeeded: boolean, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const patch: Partial<BankConnection> = succeeded ? { lastSyncAt: at, lastSuccessAt: at } : { lastSyncAt: at };
        return Promise.resolve(
            this.mutate(
                (row: BankConnection): boolean =>
                    row.id === id &&
                    row.provider === MALVO_PROVIDER &&
                    (!succeeded || row.status === 'active' || row.status === 'needs_attention') &&
                    matchesVersion(row, expectedVersion),
                patch
            )[0] ?? null
        );
    }

    public expireStaleAwaitingWithoutItemAcrossTenants(cutoff: Date): Promise<number> {
        const changed: BankConnection[] = this.mutate(
            (row: BankConnection): boolean =>
                isStaleAwaitingRow(row, cutoff) && (row.externalItemId === null || row.authorizationRequestedAt === null),
            { status: 'expired', statusReason: 'authorization_expired' }
        );
        return Promise.resolve(changed.length);
    }

    public listStaleAwaitingWithItemAcrossTenants(cutoff: Date): Promise<StaleAwaitingConnection[]> {
        const rows: StaleAwaitingConnection[] = this.activeMalvo()
            .filter(
                (row: BankConnection): row is BankConnection & { authorizationRequestedAt: Date } =>
                    isStaleAwaitingRow(row, cutoff) && row.externalItemId !== null && row.authorizationRequestedAt !== null
            )
            .map((row): StaleAwaitingConnection => ({
                id: row.id,
                companyId: row.companyId,
                authorizationRequestedAt: row.authorizationRequestedAt
            }));
        return Promise.resolve(rows);
    }

    public countByStatusAcrossTenants(): Promise<{ status: string; total: number }[]> {
        const totals: Map<string, number> = new Map<string, number>();
        for (const row of this.activeMalvo()) {
            totals.set(row.status, (totals.get(row.status) ?? 0) + 1);
        }
        return Promise.resolve([...totals.entries()].map(([status, total]) => ({ status, total })));
    }

    public setStatus(id: string, status: string, statusReason: string | null = null): void {
        this.mutate((row: BankConnection): boolean => row.id === id, { status, statusReason });
    }

    private activeMalvo(): BankConnection[] {
        return this.rows.filter((row: BankConnection): boolean => row.deletedAt === null && row.provider === MALVO_PROVIDER);
    }

    private awaitingConflictFor(id: string, state: Partial<BankConnection>): Error | null {
        const target: BankConnection | undefined = this.activeMalvo().find((row: BankConnection): boolean => row.id === id);
        if (target === undefined || state.status !== 'awaiting_authorization' || target.connectorId === null) {
            return null;
        }
        const conflict: boolean = this.activeMalvo().some(
            (row: BankConnection): boolean =>
                row.id !== id && row.connectorId === target.connectorId && row.status === 'awaiting_authorization'
        );
        return conflict
            ? Object.assign(new Error('unique violation'), { code: '23505', constraint: AWAITING_CONNECTION_UNIQUE_CONSTRAINT })
            : null;
    }

    private mutate(match: (row: BankConnection) => boolean, patch: Partial<BankConnection>): BankConnection[] {
        const changed: BankConnection[] = [];
        this.rows = this.rows.map((row: BankConnection): BankConnection => {
            if (row.deletedAt !== null || !match(row)) {
                return row;
            }
            const updated: BankConnection = { ...row, ...patch, updatedAt: new Date() };
            changed.push(updated);
            return updated;
        });
        return changed;
    }

    private buildRow(input: ConnectionSeed): BankConnection {
        const status: string = input.status ?? 'active';
        const createdAt: Date = input.createdAt ?? new Date();
        return {
            id: input.id ?? nextId(),
            companyId: input.companyId ?? COMPANY_ID,
            provider: input.provider ?? MALVO_PROVIDER,
            externalItemId: input.externalItemId,
            ...metadataOf(input),
            status,
            statusReason: input.statusReason ?? null,
            authorizationRequestedAt: defaultRequestedAt(input, status, createdAt),
            lastSyncAt: null,
            lastSuccessAt: input.lastSuccessAt ?? null,
            createdAt,
            updatedAt: new Date(),
            deletedAt: null
        };
    }
}

export class InMemoryLinksRepository {
    public rows: BankConnectionAccount[] = [];

    public link(connectionId: string, accountId: string): void {
        this.rows = [
            ...this.rows,
            {
                id: nextId(),
                companyId: COMPANY_ID,
                connectionId,
                accountId,
                externalAccountId: `ext-${accountId}`,
                syncedThrough: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                deletedAt: null
            }
        ];
    }

    public listByConnections(ids: readonly string[]): Promise<BankConnectionAccount[]> {
        return Promise.resolve(
            this.rows.filter((row: BankConnectionAccount): boolean => row.deletedAt === null && ids.includes(row.connectionId))
        );
    }

    public upsertLink(connectionId: string, accountId: string, externalAccountId: string): Promise<BankConnectionAccount> {
        const existing: BankConnectionAccount | undefined = this.rows.find(
            (row: BankConnectionAccount): boolean =>
                row.deletedAt === null && row.connectionId === connectionId && row.externalAccountId === externalAccountId
        );
        if (existing !== undefined) {
            return Promise.resolve(existing);
        }
        const created: BankConnectionAccount = {
            id: nextId(),
            companyId: COMPANY_ID,
            connectionId,
            accountId,
            externalAccountId,
            syncedThrough: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null
        };
        this.rows = [...this.rows, created];
        return Promise.resolve(created);
    }

    public advance(id: string, syncedThrough: string): Promise<BankConnectionAccount | null> {
        const current: BankConnectionAccount | undefined = this.rows.find((row: BankConnectionAccount): boolean => row.id === id);
        if (current === undefined) {
            return Promise.resolve(null);
        }
        const updated: BankConnectionAccount = { ...current, syncedThrough: new Date(`${syncedThrough}T12:00:00`) };
        this.rows = this.rows.map((row: BankConnectionAccount): BankConnectionAccount => (row.id === id ? updated : row));
        return Promise.resolve(updated);
    }

    public unlinkConnections(ids: readonly string[]): Promise<BankConnectionAccount[]> {
        const removed: BankConnectionAccount[] = this.rows.filter(
            (row: BankConnectionAccount): boolean => row.deletedAt === null && ids.includes(row.connectionId)
        );
        this.rows = this.rows.map((row: BankConnectionAccount): BankConnectionAccount =>
            removed.includes(row) ? { ...row, deletedAt: new Date() } : row
        );
        return Promise.resolve(removed);
    }
}

export class InMemoryRunsRepository {
    public rows: BankSyncRun[] = [];

    public latestByConnections(ids: readonly string[]): Promise<BankSyncRun[]> {
        return Promise.resolve(this.rows.filter((row: BankSyncRun): boolean => ids.includes(row.connectionId)));
    }

    public begin(connectionId: string, trigger: string, startedAt: Date = new Date()): Promise<BankSyncRun> {
        const run: BankSyncRun = {
            id: nextId(),
            companyId: COMPANY_ID,
            connectionId,
            trigger,
            status: 'running',
            accounts: 0,
            fetched: 0,
            inserted: 0,
            updated: 0,
            duplicates: 0,
            failureCode: null,
            startedAt,
            finishedAt: null,
            createdAt: startedAt,
            updatedAt: startedAt,
            deletedAt: null
        };
        this.rows = [...this.rows, run];
        return Promise.resolve(run);
    }

    public conclude(
        id: string,
        status: string,
        counts: { accounts: number; fetched: number; inserted: number; updated: number; duplicates: number },
        failureCode: string | null
    ): Promise<BankSyncRun | null> {
        return Promise.resolve(this.patch(id, { status, ...counts, failureCode, finishedAt: new Date() }));
    }

    public interruptStale(connectionId: string, startedBefore: Date): Promise<BankSyncRun[]> {
        const stale: BankSyncRun[] = this.rows.filter(
            (row: BankSyncRun): boolean => row.connectionId === connectionId && row.status === 'running' && row.startedAt < startedBefore
        );
        stale.forEach((row: BankSyncRun): void => {
            this.patch(row.id, { status: 'failed', failureCode: 'interrupted', finishedAt: new Date() });
        });
        return Promise.resolve(stale);
    }

    public findRunningSince(ids: readonly string[], since: Date): Promise<BankSyncRun[]> {
        return Promise.resolve(
            this.rows.filter(
                (row: BankSyncRun): boolean => ids.includes(row.connectionId) && row.status === 'running' && row.startedAt >= since
            )
        );
    }

    public pruneBeyond(connectionId: string, keep: number): Promise<number> {
        const own: BankSyncRun[] = this.rows
            .filter((row: BankSyncRun): boolean => row.connectionId === connectionId)
            .sort((left: BankSyncRun, right: BankSyncRun): number => right.startedAt.getTime() - left.startedAt.getTime());
        const surplus: Set<string> = new Set<string>(own.slice(keep).map((row: BankSyncRun): string => row.id));
        this.rows = this.rows.filter((row: BankSyncRun): boolean => !surplus.has(row.id));
        return Promise.resolve(surplus.size);
    }

    private patch(id: string, patch: Partial<BankSyncRun>): BankSyncRun | null {
        const current: BankSyncRun | undefined = this.rows.find((row: BankSyncRun): boolean => row.id === id);
        if (current === undefined) {
            return null;
        }
        const updated: BankSyncRun = { ...current, ...patch, updatedAt: new Date() };
        this.rows = this.rows.map((row: BankSyncRun): BankSyncRun => (row.id === id ? updated : row));
        return updated;
    }
}

function newPendingDeletionRow(input: NewPendingItemDeletion): BankPendingItemDeletion {
    const now: Date = new Date();
    return {
        id: nextId(),
        connectionId: input.connectionId,
        externalItemId: input.externalItemId,
        reason: input.reason,
        expectedAuthorizationRequestedAt: input.expectedAuthorizationRequestedAt,
        attempts: 0,
        lastAttemptAt: null,
        lastFailureReason: null,
        createdAt: now,
        updatedAt: now
    };
}

function comparePendingRetryOrder(left: BankPendingItemDeletion, right: BankPendingItemDeletion): number {
    const leftAttempt: number = left.lastAttemptAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    const rightAttempt: number = right.lastAttemptAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    if (leftAttempt !== rightAttempt) {
        return leftAttempt - rightAttempt;
    }
    return left.createdAt.getTime() - right.createdAt.getTime();
}

export class InMemoryPendingItemDeletionsRepository {
    public rows: BankPendingItemDeletion[] = [];

    public record(input: NewPendingItemDeletion): Promise<BankPendingItemDeletion> {
        const existing: BankPendingItemDeletion | undefined = this.rows.find(
            (row: BankPendingItemDeletion): boolean =>
                row.connectionId === input.connectionId && row.externalItemId === input.externalItemId
        );
        if (existing === undefined) {
            const created: BankPendingItemDeletion = newPendingDeletionRow(input);
            this.rows = [...this.rows, created];
            return Promise.resolve(created);
        }
        return Promise.resolve(this.recordConflict(existing, input));
    }

    public findById(id: string): Promise<BankPendingItemDeletion | null> {
        return Promise.resolve(this.rows.find((row: BankPendingItemDeletion): boolean => row.id === id) ?? null);
    }

    public findByPair(connectionId: string, externalItemId: string): Promise<BankPendingItemDeletion | null> {
        return Promise.resolve(
            this.rows.find(
                (row: BankPendingItemDeletion): boolean => row.connectionId === connectionId && row.externalItemId === externalItemId
            ) ?? null
        );
    }

    public listForRetry(limit: number): Promise<BankPendingItemDeletion[]> {
        return Promise.resolve(
            [...this.rows]
                .sort((left: BankPendingItemDeletion, right: BankPendingItemDeletion): number => comparePendingRetryOrder(left, right))
                .slice(0, limit)
        );
    }

    public recordFailure(id: string, attempts: number, failureReason: string, at: Date): Promise<BankPendingItemDeletion | null> {
        const existing: BankPendingItemDeletion | undefined = this.rows.find((row: BankPendingItemDeletion): boolean => row.id === id);
        if (existing === undefined) {
            return Promise.resolve(null);
        }
        return Promise.resolve(this.replace(id, { attempts, lastAttemptAt: at, lastFailureReason: failureReason, updatedAt: at }));
    }

    public resolve(id: string): Promise<void> {
        this.rows = this.rows.filter((row: BankPendingItemDeletion): boolean => row.id !== id);
        return Promise.resolve();
    }

    public resolveByPair(connectionId: string, externalItemId: string): Promise<void> {
        this.rows = this.rows.filter(
            (row: BankPendingItemDeletion): boolean => !(row.connectionId === connectionId && row.externalItemId === externalItemId)
        );
        return Promise.resolve();
    }

    public resolveIfExpiredVersion(id: string, expectedAuthorizationRequestedAt: Date | null): Promise<void> {
        this.rows = this.rows.filter(
            (row: BankPendingItemDeletion): boolean =>
                !(
                    row.id === id &&
                    row.reason === PENDING_DELETION_REASONS.expired &&
                    sameTimestamp(row.expectedAuthorizationRequestedAt, expectedAuthorizationRequestedAt)
                )
        );
        return Promise.resolve();
    }

    private recordConflict(existing: BankPendingItemDeletion, input: NewPendingItemDeletion): BankPendingItemDeletion {
        if (input.reason === PENDING_DELETION_REASONS.expired) {
            if (existing.reason !== PENDING_DELETION_REASONS.expired) {
                return existing;
            }
            return this.replace(existing.id, {
                expectedAuthorizationRequestedAt: input.expectedAuthorizationRequestedAt,
                updatedAt: new Date()
            });
        }
        return this.replace(existing.id, {
            reason: input.reason,
            expectedAuthorizationRequestedAt: null,
            updatedAt: new Date()
        });
    }

    private replace(id: string, patch: Partial<BankPendingItemDeletion>): BankPendingItemDeletion {
        const current: BankPendingItemDeletion | undefined = this.rows.find((row: BankPendingItemDeletion): boolean => row.id === id);
        if (current === undefined) {
            throw new Error('pending item deletion not found');
        }
        const updated: BankPendingItemDeletion = { ...current, ...patch };
        this.rows = this.rows.map((row: BankPendingItemDeletion): BankPendingItemDeletion => (row.id === id ? updated : row));
        return updated;
    }
}

export class RecordingPublisher extends QueuePublisherPort {
    public readonly published: { queue: QueueName; type: string; payload: unknown; options: PublishOptions | undefined }[] = [];
    public readonly removed: { queue: QueueName; jobId: string }[] = [];

    public publish(queue: QueueName, type: string, payload: unknown, options?: PublishOptions): Promise<void> {
        this.published.push({ queue, type, payload, options });
        return Promise.resolve();
    }

    public remove(queue: QueueName, jobId: string): Promise<void> {
        this.removed.push({ queue, jobId });
        return Promise.resolve();
    }
}

export class InMemoryLockRedis {
    public readonly held: Map<string, { value: string; expiresAt: number }> = new Map();

    public acquireLock(key: string, ttlMs: number, value: string): Promise<boolean> {
        const existing = this.held.get(key);
        if (existing !== undefined && existing.expiresAt > Date.now()) {
            return Promise.resolve(false);
        }
        this.held.set(key, { value, expiresAt: Date.now() + ttlMs });
        return Promise.resolve(true);
    }

    public releaseLock(key: string, value: string): Promise<boolean> {
        const existing = this.held.get(key);
        if (existing?.value !== value) {
            return Promise.resolve(false);
        }
        this.held.delete(key);
        return Promise.resolve(true);
    }
}

export interface AccountSummary {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly numberLast4: string | null;
}

const PATH_DEFAULTS: Pick<
    ConfigType<typeof bankConnectionsConfig>,
    'MALVO_AUTH_PATH' | 'MALVO_CONNECTORS_PATH' | 'MALVO_ITEM_PATH' | 'MALVO_ACCOUNTS_PATH' | 'MALVO_TRANSACTIONS_PATH'
> = {
    MALVO_AUTH_PATH: '/auth',
    MALVO_CONNECTORS_PATH: '/connectors',
    MALVO_ITEM_PATH: '/items',
    MALVO_ACCOUNTS_PATH: '/accounts',
    MALVO_TRANSACTIONS_PATH: '/v2/transactions'
};

const SYNC_DEFAULTS: Pick<
    ConfigType<typeof bankConnectionsConfig>,
    | 'MALVO_INCLUDE_SANDBOX'
    | 'MALVO_SYNC_JOBS_PER_MINUTE'
    | 'MALVO_SYNC_SPACING_MS'
    | 'MALVO_INITIAL_HISTORY_DAYS'
    | 'MALVO_SHIFT_INSTALLMENT_DATES'
    | 'MOCK_MALVO_FORCE_401'
> = {
    MALVO_INCLUDE_SANDBOX: false,
    MALVO_SYNC_JOBS_PER_MINUTE: 30,
    MALVO_SYNC_SPACING_MS: 2000,
    MALVO_INITIAL_HISTORY_DAYS: 365,
    MALVO_SHIFT_INSTALLMENT_DATES: false,
    MOCK_MALVO_FORCE_401: false
};

export function configOf(overrides: Partial<ConfigType<typeof bankConnectionsConfig>> = {}): ConfigType<typeof bankConnectionsConfig> {
    const driver = overrides.MALVO_DRIVER ?? 'mock';
    return {
        MALVO_DRIVER: driver,
        MALVO_ENABLED: driver !== 'off',
        MALVO_CLIENT_ID: CLIENT_ID,
        MALVO_CLIENT_SECRET: SENTINEL,
        MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL,
        MALVO_WEBHOOK_BASE_URL: null,
        MALVO_BASE_URL: 'https://malvo.invalid',
        APP_URL: 'http://localhost:5173',
        MALVO_HTTP_TIMEOUT_MS: 1000,
        ...PATH_DEFAULTS,
        ...SYNC_DEFAULTS,
        MOCK_MALVO_REVOKED_ITEMS: [],
        ...overrides
    };
}

export interface Fixture {
    readonly credentials: InMemoryCredentialsRepository;
    readonly connections: InMemoryConnectionsRepository;
    readonly links: InMemoryLinksRepository;
    readonly runs: InMemoryRunsRepository;
    readonly pendingDeletions: InMemoryPendingItemDeletionsRepository;
    readonly publisher: RecordingPublisher;
    readonly lockRedis: InMemoryLockRedis;
    readonly locks: BankConnectionLockService;
    readonly logCalls: unknown[];
    readonly metricCalls: unknown[];
    readonly accountService: { findByIds: ReturnType<typeof vi.fn>; removeProviderAccounts: ReturnType<typeof vi.fn> };
    readonly mockDriver: MockMalvoClientDriver;
    readonly client: MalvoClientPort;
    readonly availability: MalvoAvailabilityService;
    readonly institutions: MalvoInstitutionsService;
    readonly itemDeletion: MalvoItemDeletionService;
    readonly connectionsApplication: ConnectionsApplication;
    readonly webhookVerifier: MalvoWebhookVerifierService;
    readonly webhookService: MalvoWebhookService;
    readonly webhookApplication: MalvoWebhookApplication;
    readonly eraser: PluggyCredentialsEraser;
    readonly connectionsEraser: BankConnectionsAccountEraser;
    readonly exporter: BankConnectionsExporter;
    readonly credentialsDomain: PluggyCredentialsDomain;
    readonly connectionDomain: BankConnectionDomain;
    readonly pendingDeletionDomain: PendingItemDeletionDomain;
    readonly seedConnection: (input: ConnectionSeed, ownerId?: string | null) => BankConnection;
}

function contextOf(companyId: string): AppContext {
    const data: { requestId: string; companyId: string; locale: 'pt-BR' } = { requestId: 'request-1', companyId, locale: 'pt-BR' };
    return {
        get: () => data,
        getOrNull: () => data,
        run: <T>(_data: unknown, fn: () => T): T => fn(),
        enrich: (): void => undefined
    };
}

interface Observability {
    readonly logCalls: unknown[];
    readonly metricCalls: unknown[];
    readonly logs: BankConnectionsLogService;
    readonly metrics: BankConnectionsMetricsService;
}

function capturingObservability(): Observability {
    const logCalls: unknown[] = [];
    const metricCalls: unknown[] = [];
    const record = (entry: unknown): number => logCalls.push(entry);
    const track = (...args: unknown[]): number => metricCalls.push(args);
    const logService: LogService = { info: record, warn: record, error: record, debug: record } as unknown as LogService;
    const metricsService: MetricsService = { count: track, observe: track, gauge: track } as unknown as MetricsService;
    return {
        logCalls,
        metricCalls,
        logs: new BankConnectionsLogService(logService),
        metrics: new BankConnectionsMetricsService(metricsService)
    };
}

function fakeAccountService(): Fixture['accountService'] {
    return {
        findByIds: vi
            .fn()
            .mockImplementation((ids: readonly string[]): Promise<AccountSummary[]> =>
                Promise.resolve(
                    ids.map((id: string): AccountSummary => ({ id, name: `Conta ${id}`, kind: 'checking', numberLast4: '1234' }))
                )
            ),
        removeProviderAccounts: vi.fn().mockResolvedValue(0)
    };
}

type BuildOptions = { config?: Partial<ConfigType<typeof bankConnectionsConfig>>; client?: MalvoClientPort };

function selectClient(
    options: BuildOptions,
    config: ConfigType<typeof bankConnectionsConfig>,
    mockDriver: MockMalvoClientDriver,
    observability: Observability
): MalvoClientPort {
    if (options.client !== undefined) {
        return new ObservedMalvoClient(options.client, observability.logs, observability.metrics);
    }
    if (config.MALVO_DRIVER === 'off') {
        return new DisabledMalvoClientDriver();
    }
    return new ObservedMalvoClient(mockDriver, observability.logs, observability.metrics);
}

interface Stores {
    readonly credentials: InMemoryCredentialsRepository;
    readonly connections: InMemoryConnectionsRepository;
    readonly links: InMemoryLinksRepository;
    readonly runs: InMemoryRunsRepository;
    readonly pendingDeletions: InMemoryPendingItemDeletionsRepository;
    readonly credentialsDomain: PluggyCredentialsDomain;
    readonly connectionDomain: BankConnectionDomain;
    readonly pendingDeletionDomain: PendingItemDeletionDomain;
}

function newStores(): Stores {
    const credentials: InMemoryCredentialsRepository = new InMemoryCredentialsRepository();
    const connections: InMemoryConnectionsRepository = new InMemoryConnectionsRepository();
    const links: InMemoryLinksRepository = new InMemoryLinksRepository();
    const runs: InMemoryRunsRepository = new InMemoryRunsRepository();
    const pendingDeletions: InMemoryPendingItemDeletionsRepository = new InMemoryPendingItemDeletionsRepository();
    return {
        credentials,
        connections,
        links,
        runs,
        pendingDeletions,
        credentialsDomain: new PluggyCredentialsDomain(credentials as never),
        connectionDomain: new BankConnectionDomain(connections as never, links as never, runs as never),
        pendingDeletionDomain: new PendingItemDeletionDomain(pendingDeletions as never)
    };
}

function logosOf(): InstitutionLogoService {
    return new InstitutionLogoService({ sha256Hex: (value: string): string => `sig-${value}` });
}

function viewsOf(
    connectionDomain: BankConnectionDomain,
    accountService: Fixture['accountService'],
    logos: InstitutionLogoService
): ConnectionViewService {
    return new ConnectionViewService(connectionDomain, accountService as unknown as FinancialAccountService, logos);
}

function seederOf(connections: InMemoryConnectionsRepository, mockDriver: MockMalvoClientDriver): Fixture['seedConnection'] {
    return (input: ConnectionSeed, ownerId?: string | null): BankConnection => {
        const row: BankConnection = connections.seed(input);
        if (row.externalItemId !== null) {
            mockDriver.bindOwner(row.externalItemId, ownerId === undefined ? row.id : ownerId);
        }
        return row;
    };
}

function initTestContext(): AppContext {
    const context: AppContext = contextOf(COMPANY_ID);
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
    ContextHolder.set(context);
    return context;
}

interface AuthServices {
    readonly availability: MalvoAvailabilityService;
    readonly authenticator: MalvoAuthenticatorService;
    readonly institutions: MalvoInstitutionsService;
    readonly locks: BankConnectionLockService;
    readonly itemDeletion: MalvoItemDeletionService;
    readonly authorization: ConnectionAuthorizationService;
    readonly checker: ConnectionCheckService;
    readonly syncPublisher: BankSyncPublisherService;
}

interface ServiceInputs {
    readonly stores: Stores;
    readonly client: MalvoClientPort;
    readonly config: ConfigType<typeof bankConnectionsConfig>;
    readonly publisher: RecordingPublisher;
    readonly lockRedis: InMemoryLockRedis;
    readonly observability: Observability;
    readonly logos: InstitutionLogoService;
    readonly context: AppContext;
}

function institutionsOf(
    inputs: ServiceInputs,
    authenticator: MalvoAuthenticatorService,
    availability: MalvoAvailabilityService
): MalvoInstitutionsService {
    return new MalvoInstitutionsService(inputs.client, authenticator, availability, inputs.logos, inputs.observability.logs);
}

function locksOf(inputs: ServiceInputs): BankConnectionLockService {
    return new BankConnectionLockService(
        inputs.lockRedis as unknown as RedisConnection,
        inputs.context,
        inputs.observability.logs,
        inputs.config
    );
}

function itemDeletionOf(
    inputs: ServiceInputs,
    authenticator: MalvoAuthenticatorService,
    locks: BankConnectionLockService
): MalvoItemDeletionService {
    return new MalvoItemDeletionService(
        inputs.stores.pendingDeletionDomain,
        inputs.stores.connectionDomain,
        authenticator,
        inputs.publisher,
        locks,
        inputs.observability.logs
    );
}

function syncPublisherOf(inputs: ServiceInputs): BankSyncPublisherService {
    return new BankSyncPublisherService(inputs.publisher, inputs.context, inputs.observability.logs);
}

function authServicesOf(inputs: ServiceInputs): AuthServices {
    const availability: MalvoAvailabilityService = new MalvoAvailabilityService(inputs.config);
    const authenticator: MalvoAuthenticatorService = new MalvoAuthenticatorService(inputs.client, availability, inputs.config);
    const institutions: MalvoInstitutionsService = institutionsOf(inputs, authenticator, availability);
    const locks: BankConnectionLockService = locksOf(inputs);
    const itemDeletion: MalvoItemDeletionService = itemDeletionOf(inputs, authenticator, locks);
    const syncPublisher: BankSyncPublisherService = syncPublisherOf(inputs);
    const checker: ConnectionCheckService = checkerOf(inputs, authenticator, syncPublisher, itemDeletion, locks);
    return {
        availability,
        authenticator,
        institutions,
        locks,
        itemDeletion,
        authorization: authorizationOf(inputs, institutions, authenticator, checker, itemDeletion, locks),
        checker,
        syncPublisher
    };
}

function authorizationOf(
    inputs: ServiceInputs,
    institutions: MalvoInstitutionsService,
    authenticator: MalvoAuthenticatorService,
    checker: ConnectionCheckService,
    itemDeletion: MalvoItemDeletionService,
    locks: BankConnectionLockService
): ConnectionAuthorizationService {
    return new ConnectionAuthorizationService(
        inputs.stores.connectionDomain,
        institutions,
        authenticator,
        checker,
        itemDeletion,
        locks,
        inputs.observability.logs
    );
}

function checkerOf(
    inputs: ServiceInputs,
    authenticator: MalvoAuthenticatorService,
    syncPublisher: BankSyncPublisherService,
    itemDeletion: MalvoItemDeletionService,
    locks: BankConnectionLockService
): ConnectionCheckService {
    const checkPublisher: AuthorizationCheckPublisherService = new AuthorizationCheckPublisherService(
        inputs.publisher,
        inputs.observability.logs
    );
    return new ConnectionCheckService(
        inputs.stores.connectionDomain,
        authenticator,
        syncPublisher,
        checkPublisher,
        itemDeletion,
        locks,
        inputs.observability.logs
    );
}

function webhookPartsOf(
    inputs: ServiceInputs,
    services: AuthServices
): Pick<Fixture, 'webhookVerifier' | 'webhookService' | 'webhookApplication'> {
    const webhookVerifier: MalvoWebhookVerifierService = new MalvoWebhookVerifierService(inputs.config);
    const webhookService: MalvoWebhookService = new MalvoWebhookService(
        inputs.stores.connectionDomain,
        services.authenticator,
        services.checker,
        services.syncPublisher,
        services.itemDeletion,
        services.locks,
        inputs.observability.logs
    );
    const webhookApplication: MalvoWebhookApplication = new MalvoWebhookApplication(
        services.availability,
        webhookVerifier,
        webhookService,
        inputs.publisher,
        inputs.observability.logs
    );
    return { webhookVerifier, webhookService, webhookApplication };
}

function connectionsAppOf(
    stores: Stores,
    accountService: Fixture['accountService'],
    logos: InstitutionLogoService,
    services: AuthServices
): ConnectionsApplication {
    return new ConnectionsApplication(
        stores.connectionDomain,
        viewsOf(stores.connectionDomain, accountService, logos),
        accountService as unknown as FinancialAccountService,
        services.institutions,
        services.authorization,
        services.checker,
        services.itemDeletion
    );
}

function accountHooksOf(stores: Stores, services: AuthServices): Pick<Fixture, 'eraser' | 'connectionsEraser' | 'exporter'> {
    return {
        eraser: new PluggyCredentialsEraser(stores.credentialsDomain),
        connectionsEraser: new BankConnectionsAccountEraser(stores.connectionDomain, services.checker, services.itemDeletion),
        exporter: new BankConnectionsExporter(stores.connectionDomain)
    };
}

function assembleFixture(inputs: ServiceInputs, mockDriver: MockMalvoClientDriver, services: AuthServices): Fixture {
    const accountService: Fixture['accountService'] = fakeAccountService();
    return {
        ...inputs.stores,
        publisher: inputs.publisher,
        lockRedis: inputs.lockRedis,
        locks: services.locks,
        logCalls: inputs.observability.logCalls,
        metricCalls: inputs.observability.metricCalls,
        accountService,
        mockDriver,
        client: inputs.client,
        availability: services.availability,
        institutions: services.institutions,
        itemDeletion: services.itemDeletion,
        connectionsApplication: connectionsAppOf(inputs.stores, accountService, inputs.logos, services),
        ...webhookPartsOf(inputs, services),
        ...accountHooksOf(inputs.stores, services),
        seedConnection: seederOf(inputs.stores.connections, mockDriver)
    };
}

export function buildFixture(options: BuildOptions = {}): Fixture {
    const context: AppContext = initTestContext();
    const config: ConfigType<typeof bankConnectionsConfig> = configOf(options.config);
    const observability: Observability = capturingObservability();
    const stores: Stores = newStores();
    const publisher: RecordingPublisher = new RecordingPublisher();
    const lockRedis: InMemoryLockRedis = new InMemoryLockRedis();
    const mockDriver: MockMalvoClientDriver = new MockMalvoClientDriver(config, new SpendingDatasetService());
    const client: MalvoClientPort = selectClient(options, config, mockDriver, observability);
    const logos: InstitutionLogoService = logosOf();
    const inputs: ServiceInputs = { stores, client, config, publisher, lockRedis, observability, logos, context };
    return assembleFixture(inputs, mockDriver, authServicesOf(inputs));
}

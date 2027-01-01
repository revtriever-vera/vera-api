import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import {
    BankConnection,
    BankSyncRun,
    ConnectionIdentity,
    EMPTY_SYNC_COUNTS,
    ITEM_IN_PROGRESS_RETRY_SECONDS,
    LEGACY_SYNC_TRIGGERS,
    MALVO_PROVIDER,
    SYNC_FAILURE_CODES,
    SYNC_RUN_STATUSES,
    SYNCABLE_CONNECTION_STATUSES,
    SyncCounts,
    SyncFailureCode,
    SyncRunStatus,
    SyncTrigger
} from '../domain/bank-connections.types';
import { SyncRunDomain } from '../domain/sync-run.domain';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoItemInProgressError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoItem } from '../ports/malvo-client.port';
import { LockOutcome } from '../services/bank-connection-lock.service';
import { BankConnectionReaderService } from '../services/bank-connection-reader.service';
import { BankConnectionsLogService } from '../services/bank-connections-log.service';
import { BankConnectionsMetricsService } from '../services/bank-connections-metrics.service';
import { ConnectionDataSyncService, DataPull, DataPullOutcome, ItemInspection } from '../services/connection-data-sync.service';
import { MalvoAuthenticatorService } from '../services/malvo-authenticator.service';
import { SyncRequestedBody, syncRequestedPayloadSchema } from '../validation/bank-connections.schemas';

export interface SyncDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

interface SyncOutcome {
    readonly status: SyncRunStatus;
    readonly counts: SyncCounts;
    readonly failureCode: SyncFailureCode | null;
    readonly directive: SyncDirective;
}

type PreparedState = { readonly kind: 'done'; readonly outcome: SyncOutcome } | { readonly kind: 'ready'; readonly item: MalvoItem };

interface StartedSync {
    readonly connection: BankConnection;
    readonly run: BankSyncRun;
    readonly startedAt: number;
    readonly state: PreparedState;
}

const NO_DIRECTIVE: SyncDirective = { retryAfterSeconds: null, failure: null };
const LOCK_BUSY_RETRY_SECONDS: number = 10;
const LOCK_BUSY_DIRECTIVE: SyncDirective = { retryAfterSeconds: LOCK_BUSY_RETRY_SECONDS, failure: null };
const MILLISECONDS: number = 1000;
const TERMINAL_PULL_FAILURES: Partial<Record<DataPullOutcome, SyncFailureCode>> = {
    revoked: SYNC_FAILURE_CODES.itemNotFound,
    owner_mismatch: SYNC_FAILURE_CODES.itemOwnerMismatch,
    interrupted: SYNC_FAILURE_CODES.interrupted
};

function isSyncable(connection: BankConnection): boolean {
    return (SYNCABLE_CONNECTION_STATUSES as readonly string[]).includes(connection.status);
}

function failed(code: SyncFailureCode, directive: SyncDirective = NO_DIRECTIVE): SyncOutcome {
    return { status: SYNC_RUN_STATUSES.failed, counts: EMPTY_SYNC_COUNTS, failureCode: code, directive };
}

function statusOf(pull: DataPull): SyncRunStatus {
    if (pull.failedAccounts === 0) {
        return SYNC_RUN_STATUSES.succeeded;
    }
    return pull.succeededAccounts > 0 ? SYNC_RUN_STATUSES.partial : SYNC_RUN_STATUSES.failed;
}

function accountFailureDirective(pull: DataPull): SyncDirective {
    return {
        retryAfterSeconds: pull.retryAfterSeconds,
        failure: pull.failure ?? new Error(SYNC_FAILURE_CODES.accountFailed)
    };
}

function outcomeOfPull(pull: DataPull): SyncOutcome {
    const terminalCode: SyncFailureCode | undefined = TERMINAL_PULL_FAILURES[pull.outcome];
    if (terminalCode !== undefined) {
        return failed(terminalCode);
    }
    if (pull.outcome === 'in_progress') {
        return failed(SYNC_FAILURE_CODES.itemInProgress, {
            retryAfterSeconds: ITEM_IN_PROGRESS_RETRY_SECONDS,
            failure: new MalvoItemInProgressError(pull.providerStatus ?? 'UPDATING')
        });
    }
    const status: SyncRunStatus = statusOf(pull);
    return {
        status,
        counts: pull.counts,
        failureCode: status === SYNC_RUN_STATUSES.succeeded ? null : SYNC_FAILURE_CODES.accountFailed,
        directive: status === SYNC_RUN_STATUSES.failed ? accountFailureDirective(pull) : NO_DIRECTIVE
    };
}

@Injectable()
export class ConnectionSyncApplication {
    public constructor(
        private readonly reader: BankConnectionReaderService,
        private readonly connections: BankConnectionDomain,
        private readonly runs: SyncRunDomain,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly data: ConnectionDataSyncService,
        private readonly logs: BankConnectionsLogService,
        private readonly metrics: BankConnectionsMetricsService
    ) {}

    public async handle(payload: unknown): Promise<SyncDirective> {
        const parsed: z.SafeParseReturnType<unknown, SyncRequestedBody> = syncRequestedPayloadSchema.safeParse(payload);
        if (!parsed.success) {
            this.logs.syncInvalidPayload();
            return NO_DIRECTIVE;
        }
        return this.dispatch(parsed.data);
    }

    public ignoreLegacyJob(type: string): void {
        this.logs.legacyJobIgnored(type);
    }

    private async dispatch(request: SyncRequestedBody): Promise<SyncDirective> {
        if (!this.authenticator.enabled) {
            this.logs.syncSkipped(request.connectionId, 'provider_disabled');
            return NO_DIRECTIVE;
        }
        if (request.trigger === LEGACY_SYNC_TRIGGERS.credentialsRotated) {
            this.logs.syncSkipped(request.connectionId, 'legacy_trigger');
            return NO_DIRECTIVE;
        }
        const identity: ConnectionIdentity | null = await this.resolveIdentity(request);
        if (identity === null) {
            return NO_DIRECTIVE;
        }
        return this.runAs(identity.companyId, identity.id, request.trigger);
    }

    private async resolveIdentity(request: SyncRequestedBody): Promise<ConnectionIdentity | null> {
        const identity: ConnectionIdentity | null = await this.reader.findByIdAcrossTenants(request.connectionId);
        if (identity === null) {
            this.logs.syncSkipped(request.connectionId, 'connection_not_found');
            return null;
        }
        if (identity.companyId !== request.companyId) {
            this.logs.syncCompanyMismatch(request.connectionId);
            return null;
        }
        if (identity.provider !== MALVO_PROVIDER) {
            this.logs.syncSkipped(request.connectionId, 'legacy_provider');
            return null;
        }
        return identity;
    }

    @AsCompany()
    private async runAs(_companyId: string, connectionId: string, trigger: SyncTrigger): Promise<SyncDirective> {
        const locked: LockOutcome<StartedSync | null> = await this.data.withConnectionLock(
            connectionId,
            async (): Promise<StartedSync | null> => this.prepareLocked(connectionId, trigger)
        );
        if (!locked.acquired) {
            return LOCK_BUSY_DIRECTIVE;
        }
        if (locked.value === null) {
            return NO_DIRECTIVE;
        }
        const started: StartedSync = locked.value;
        const outcome: SyncOutcome =
            started.state.kind === 'done' ? started.state.outcome : await this.collect(started.connection, started.state.item);
        await this.settle(started.connection, started.run, trigger, outcome, Date.now() - started.startedAt);
        return outcome.directive;
    }

    private async prepareLocked(connectionId: string, trigger: SyncTrigger): Promise<StartedSync | null> {
        const connection: BankConnection | null = await this.connections.find(connectionId);
        if (connection === null || !isSyncable(connection)) {
            this.logs.syncSkipped(connectionId, 'not_syncable');
            return null;
        }
        const run: BankSyncRun = await this.runs.begin(connection.id, trigger);
        const startedAt: number = Date.now();
        return { connection, run, startedAt, state: await this.inspect(connection) };
    }

    private async inspect(connection: BankConnection): Promise<PreparedState> {
        try {
            const inspection: ItemInspection = await this.authenticator.withSession(
                async (session: MalvoSession): Promise<ItemInspection> => this.data.inspect(connection, session)
            );
            return inspection.kind === 'done'
                ? { kind: 'done', outcome: outcomeOfPull(inspection.pull) }
                : { kind: 'ready', item: inspection.item };
        } catch (error: unknown) {
            return { kind: 'done', outcome: this.failureOf(error, connection) };
        }
    }

    private async collect(connection: BankConnection, item: MalvoItem): Promise<SyncOutcome> {
        try {
            const pull: DataPull = await this.authenticator.withSession(async (session: MalvoSession): Promise<DataPull> =>
                this.data.collect(connection, item, session)
            );
            return outcomeOfPull(pull);
        } catch (error: unknown) {
            return this.failureOf(error, connection);
        }
    }

    private failureOf(error: unknown, connection: BankConnection): SyncOutcome {
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.syncAuthFailed(connection.id);
            return failed(SYNC_FAILURE_CODES.providerAuthFailed, { retryAfterSeconds: null, failure: error });
        }
        if (error instanceof MalvoUnavailableError) {
            const code: SyncFailureCode =
                error.reason === 'rate_limited' ? SYNC_FAILURE_CODES.rateLimited : SYNC_FAILURE_CODES.providerUnavailable;
            return failed(code, { retryAfterSeconds: error.retryAfterSeconds, failure: error });
        }
        return failed(SYNC_FAILURE_CODES.unexpected, { retryAfterSeconds: null, failure: error });
    }

    private async settle(
        connection: BankConnection,
        run: BankSyncRun,
        trigger: SyncTrigger,
        outcome: SyncOutcome,
        durationMs: number
    ): Promise<void> {
        await this.runs.conclude(run.id, outcome.status, outcome.counts, outcome.failureCode);
        if (outcome.failureCode !== SYNC_FAILURE_CODES.providerAuthFailed && outcome.failureCode !== SYNC_FAILURE_CODES.interrupted) {
            await this.connections.recordSync(
                connection.id,
                outcome.status !== SYNC_RUN_STATUSES.failed,
                connection.authorizationRequestedAt
            );
        }
        await this.runs.prune(connection.id);
        this.metrics.syncFinished(trigger, outcome.status, durationMs / MILLISECONDS);
        this.metrics.transactionsFetched(outcome.counts.fetched);
        this.logs.syncFinished({
            connectionId: connection.id,
            runId: run.id,
            trigger,
            status: outcome.status,
            ...outcome.counts,
            durationMs,
            failureCode: outcome.failureCode
        });
    }
}

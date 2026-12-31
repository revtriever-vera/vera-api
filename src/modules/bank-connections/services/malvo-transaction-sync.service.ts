import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { DateUtil } from '../../../shared/utils/date.util';
import { IngestionResult, TransactionIngestionService } from '../../transactions/services/transaction-ingestion.service';
import { bankConnectionsConfig } from '../config/bank-connections.config';
import { EMPTY_SYNC_COUNTS, MAX_TRANSACTION_PAGES, SyncCounts } from '../domain/bank-connections.types';
import { ConnectionLinkDomain } from '../domain/connection-link.domain';
import { MappedTransactions, TransactionMappingContext, mapTransactions } from '../domain/malvo-transaction.mapper';
import { errorNameOf, isFatalSyncError, isRateLimited } from '../domain/sync-failure';
import { SyncWindow, syncWindowOf } from '../domain/sync-window';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoTransactionPage, MalvoTransactionQuery } from '../ports/malvo-client.port';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { LinkedMalvoAccount } from './malvo-account-sync.service';

export interface TransactionSyncOutcome {
    readonly counts: SyncCounts;
    readonly succeeded: number;
    readonly failed: number;
    readonly failure: unknown;
    readonly retryAfterSeconds: number | null;
}

type AccountSyncResult = { readonly ok: true; readonly counts: SyncCounts } | { readonly ok: false; readonly error: unknown };

interface SyncBatchState {
    counts: SyncCounts;
    succeeded: number;
    failure: unknown;
    retryAfterSeconds: number | null;
}

function recordResult(state: SyncBatchState, result: AccountSyncResult): void {
    if (!result.ok) {
        state.failure = state.failure ?? result.error;
        state.retryAfterSeconds = maxRetryAfter(state.retryAfterSeconds, retryAfterOf(result.error));
        return;
    }
    state.counts = merged(state.counts, result.counts);
    state.succeeded += 1;
}

function retryAfterOf(error: unknown): number | null {
    return error instanceof MalvoUnavailableError ? error.retryAfterSeconds : null;
}

function maxRetryAfter(left: number | null, right: number | null): number | null {
    if (left === null) {
        return right;
    }
    if (right === null) {
        return left;
    }
    return Math.max(left, right);
}

function fatalWithWait(error: unknown, accumulatedRetryAfter: number | null): unknown {
    if (!isRateLimited(error)) {
        return error;
    }
    const wait: number | null = maxRetryAfter(accumulatedRetryAfter, error.retryAfterSeconds);
    return wait === error.retryAfterSeconds ? error : new MalvoUnavailableError(error.reason, error.httpStatus, wait);
}

function dateOnlyOf(value: Date | string | null): string | null {
    if (value === null) {
        return null;
    }
    return typeof value === 'string' ? value.slice(0, 10) : DateUtil.onlyLocalDateString(value);
}

function plus(counts: SyncCounts, page: MalvoTransactionPage, mapped: MappedTransactions, result: IngestionResult | null): SyncCounts {
    return {
        accounts: counts.accounts,
        fetched: counts.fetched + page.items.length,
        inserted: counts.inserted + (result?.inserted ?? 0),
        updated: counts.updated + (result?.updated ?? 0),
        duplicates: counts.duplicates + (result?.duplicates ?? 0) + (result?.superseded ?? 0),
        skippedPending: counts.skippedPending + mapped.skippedPending
    };
}

function merged(left: SyncCounts, right: SyncCounts): SyncCounts {
    return {
        accounts: left.accounts + right.accounts,
        fetched: left.fetched + right.fetched,
        inserted: left.inserted + right.inserted,
        updated: left.updated + right.updated,
        duplicates: left.duplicates + right.duplicates,
        skippedPending: left.skippedPending + right.skippedPending
    };
}

function nextCursorOf(next: string | null, seen: Set<string>): string | null {
    if (next === null) {
        return null;
    }
    if (seen.has(next)) {
        throw new MalvoUnavailableError('format_invalid', null, null);
    }
    seen.add(next);
    return next;
}

@Injectable()
export class MalvoTransactionSyncService {
    public constructor(
        private readonly client: MalvoClientPort,
        private readonly ingestion: TransactionIngestionService,
        private readonly links: ConnectionLinkDomain,
        private readonly logs: BankConnectionsLogService,
        @Inject(bankConnectionsConfig.KEY) private readonly config: ConfigType<typeof bankConnectionsConfig>
    ) {}

    public async syncAccounts(
        session: MalvoSession,
        accounts: readonly LinkedMalvoAccount[],
        today: string,
        connectionId: string,
        advanceWatermark: boolean
    ): Promise<TransactionSyncOutcome> {
        const state: SyncBatchState = { counts: EMPTY_SYNC_COUNTS, succeeded: 0, failure: null, retryAfterSeconds: null };
        for (const account of accounts) {
            recordResult(state, await this.syncSafely(session, account, today, connectionId, advanceWatermark, state.retryAfterSeconds));
        }
        return { ...state, failed: accounts.length - state.succeeded };
    }

    private async syncSafely(
        session: MalvoSession,
        account: LinkedMalvoAccount,
        today: string,
        connectionId: string,
        advanceWatermark: boolean,
        accumulatedRetryAfter: number | null
    ): Promise<AccountSyncResult> {
        try {
            return { ok: true, counts: await this.syncAccount(session, account, today, advanceWatermark) };
        } catch (error: unknown) {
            if (isFatalSyncError(error)) {
                throw fatalWithWait(error, accumulatedRetryAfter);
            }
            this.logs.syncAccountFailed(connectionId, errorNameOf(error));
            return { ok: false, error };
        }
    }

    private async syncAccount(
        session: MalvoSession,
        account: LinkedMalvoAccount,
        today: string,
        advanceWatermark: boolean
    ): Promise<SyncCounts> {
        const window: SyncWindow = syncWindowOf(dateOnlyOf(account.link.syncedThrough), today, this.config.MALVO_INITIAL_HISTORY_DAYS);
        const context: TransactionMappingContext = {
            currency: account.local.currency,
            credit: account.local.kind === 'credit_card',
            shiftInstallmentDates: this.config.MALVO_SHIFT_INSTALLMENT_DATES
        };
        const counts: SyncCounts = await this.pullPages(session, account, window, context);
        if (advanceWatermark) {
            await this.links.advance(account.link.id, window.to);
        }
        return { ...counts, accounts: 1 };
    }

    private async pullPages(
        session: MalvoSession,
        account: LinkedMalvoAccount,
        window: SyncWindow,
        context: TransactionMappingContext
    ): Promise<SyncCounts> {
        const seen: Set<string> = new Set<string>();
        let counts: SyncCounts = EMPTY_SYNC_COUNTS;
        let cursor: string | null = null;
        let pages: number = 0;
        do {
            const page: MalvoTransactionPage = await this.client.listTransactions(session, this.queryOf(account, window, cursor));
            counts = await this.ingestPage(account, page, context, counts);
            cursor = nextCursorOf(page.next, seen);
            pages += 1;
        } while (cursor !== null && pages < MAX_TRANSACTION_PAGES);
        if (cursor !== null) {
            throw new RangeError('transaction_pagination_limit');
        }
        return counts;
    }

    private queryOf(account: LinkedMalvoAccount, window: SyncWindow, cursor: string | null): MalvoTransactionQuery {
        return { accountId: account.account.id, from: window.from, to: window.to, cursor };
    }

    private async ingestPage(
        account: LinkedMalvoAccount,
        page: MalvoTransactionPage,
        context: TransactionMappingContext,
        counts: SyncCounts
    ): Promise<SyncCounts> {
        const mapped: MappedTransactions = mapTransactions(page.items, context);
        const result: IngestionResult | null =
            mapped.items.length === 0
                ? null
                : await this.ingestion.ingest({ accountId: account.local.id, source: 'bank_connection', items: mapped.items });
        return plus(counts, page, mapped, result);
    }
}

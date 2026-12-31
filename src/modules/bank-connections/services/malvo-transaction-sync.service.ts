import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { DateUtil } from '../../../shared/utils/date.util';
import { IngestionResult, TransactionIngestionService } from '../../transactions/services/transaction-ingestion.service';
import { bankConnectionsConfig } from '../config/bank-connections.config';
import { EMPTY_SYNC_COUNTS, MAX_TRANSACTION_PAGES, SyncCounts } from '../domain/bank-connections.types';
import { ConnectionLinkDomain } from '../domain/connection-link.domain';
import { MappedTransactions, TransactionMappingContext, earlierDate, mapTransactions } from '../domain/malvo-transaction.mapper';
import { errorNameOf, isFatalSyncError } from '../domain/sync-failure';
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
}

interface PulledPages {
    readonly counts: SyncCounts;
    readonly oldestPendingDate: string | null;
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
        let counts: SyncCounts = EMPTY_SYNC_COUNTS;
        let succeeded: number = 0;
        for (const account of accounts) {
            const synced: SyncCounts | null = await this.syncSafely(session, account, today, connectionId, advanceWatermark);
            counts = synced === null ? counts : merged(counts, synced);
            succeeded += synced === null ? 0 : 1;
        }
        return { counts, succeeded, failed: accounts.length - succeeded };
    }

    private async syncSafely(
        session: MalvoSession,
        account: LinkedMalvoAccount,
        today: string,
        connectionId: string,
        advanceWatermark: boolean
    ): Promise<SyncCounts | null> {
        try {
            return await this.syncAccount(session, account, today, advanceWatermark);
        } catch (error: unknown) {
            if (isFatalSyncError(error)) {
                throw error;
            }
            this.logs.syncAccountFailed(connectionId, errorNameOf(error));
            return null;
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
        const pulled: PulledPages = await this.pullPages(session, account, window, context);
        if (advanceWatermark) {
            await this.links.advance(account.link.id, earlierDate(window.to, pulled.oldestPendingDate) ?? window.to);
        }
        return { ...pulled.counts, accounts: 1 };
    }

    private async pullPages(
        session: MalvoSession,
        account: LinkedMalvoAccount,
        window: SyncWindow,
        context: TransactionMappingContext
    ): Promise<PulledPages> {
        const seen: Set<string> = new Set<string>();
        let state: PulledPages = { counts: EMPTY_SYNC_COUNTS, oldestPendingDate: null };
        let cursor: string | null = null;
        let pages: number = 0;
        do {
            const page: MalvoTransactionPage = await this.client.listTransactions(session, this.queryOf(account, window, cursor));
            state = await this.ingestPage(account, page, context, state);
            cursor = nextCursorOf(page.next, seen);
            pages += 1;
        } while (cursor !== null && pages < MAX_TRANSACTION_PAGES);
        if (cursor !== null) {
            throw new RangeError('transaction_pagination_limit');
        }
        return state;
    }

    private queryOf(account: LinkedMalvoAccount, window: SyncWindow, cursor: string | null): MalvoTransactionQuery {
        return { accountId: account.account.id, from: window.from, to: window.to, cursor };
    }

    private async ingestPage(
        account: LinkedMalvoAccount,
        page: MalvoTransactionPage,
        context: TransactionMappingContext,
        state: PulledPages
    ): Promise<PulledPages> {
        const mapped: MappedTransactions = mapTransactions(page.items, context);
        const result: IngestionResult | null =
            mapped.items.length === 0
                ? null
                : await this.ingestion.ingest({ accountId: account.local.id, source: 'bank_connection', items: mapped.items });
        return {
            counts: plus(state.counts, page, mapped, result),
            oldestPendingDate: earlierDate(state.oldestPendingDate, mapped.oldestPendingDate)
        };
    }
}

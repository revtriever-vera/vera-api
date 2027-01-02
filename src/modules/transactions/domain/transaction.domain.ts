import { Injectable } from '@nestjs/common';
import { ExportCursor, RowSelection, TransactionsRepository } from '../repositories/transactions.repository';
import { addDays } from './calendar';
import { chunkOf } from './collections';
import { TransactionLimitReachedError, TransactionNotFoundError } from './transactions.errors';
import {
    AccountDateRange,
    AccountStats,
    CategorizationOutcome,
    CategoryNet,
    DateRange,
    INGESTION_CHUNK_SIZE,
    LedgerRange,
    LedgerRow,
    MAX_TRANSACTIONS_PER_COMPANY,
    MonthlyCategoryNet,
    MonthRange,
    NewTransaction,
    Transaction,
    TransactionFilter,
    TransactionPatch,
    TransactionTotals,
    UncategorizedFilter,
    UncategorizedGroupMatch,
    UncategorizedGroupRow
} from './transactions.types';

export type { ExportCursor, RowSelection };

@Injectable()
export class TransactionDomain {
    public constructor(private readonly transactions: TransactionsRepository) {}

    public newId(): string {
        return this.transactions.newId();
    }

    public async require(id: string): Promise<Transaction> {
        const found: Transaction | null = await this.transactions.findById(id);
        if (found === null) {
            throw new TransactionNotFoundError(id);
        }
        return found;
    }

    public async assertRoomFor(additional: number): Promise<void> {
        if (additional > 0 && (await this.transactions.countActive()) + additional > MAX_TRANSACTIONS_PER_COMPANY) {
            throw new TransactionLimitReachedError(MAX_TRANSACTIONS_PER_COMPANY);
        }
    }

    public async findByExternalIds(accountId: string, externalIds: readonly string[]): Promise<Transaction[]> {
        return this.transactions.findByExternalIds(accountId, externalIds);
    }

    public async findAbsorbing(accountId: string, externalIds: readonly string[]): Promise<Transaction[]> {
        return this.transactions.findAbsorbing(accountId, externalIds);
    }

    public async providerRows(accountId: string, fromDate: string, toDate: string): Promise<Transaction[]> {
        return this.transactions.listProviderRows(accountId, addDays(fromDate, -1), addDays(toDate, 1));
    }

    public async fileRows(accountId: string, fromDate: string, toDate: string): Promise<Transaction[]> {
        return this.transactions.listFileRows(accountId, addDays(fromDate, -1), addDays(toDate, 1));
    }

    public async insertMany(rows: readonly NewTransaction[]): Promise<string[]> {
        return this.transactions.insertManyIfAbsent(rows);
    }

    public async patch(id: string, patch: TransactionPatch): Promise<Transaction> {
        const patched: Transaction | null = await this.transactions.patch(id, patch);
        if (patched === null) {
            throw new TransactionNotFoundError(id);
        }
        return patched;
    }

    public async remove(id: string): Promise<void> {
        const removed: Transaction | null = await this.transactions.softDelete(id);
        if (removed === null) {
            throw new TransactionNotFoundError(id);
        }
    }

    public async markSuperseded(id: string, supersededById: string): Promise<void> {
        await this.transactions.markSuperseded(id, supersededById);
    }

    public async markAbsorbed(id: string, absorbedExternalId: string, absorbedImportId: string | null): Promise<void> {
        await this.transactions.markAbsorbed(id, absorbedExternalId, absorbedImportId);
    }

    public async listPage(filter: TransactionFilter, page: number, pageSize: number): Promise<Transaction[]> {
        return this.transactions.listPage(filter, page, pageSize);
    }

    public async ledgerRows(range: LedgerRange, realOnly: boolean): Promise<LedgerRow[]> {
        return this.transactions.ledgerRows(range, realOnly);
    }

    public async activitySpans(month: string, realOnly: boolean): Promise<AccountDateRange[]> {
        return this.transactions.activitySpans(month, realOnly);
    }

    public async listAfter(filter: TransactionFilter, cursor: ExportCursor | null, size: number): Promise<Transaction[]> {
        return this.transactions.listAfter(filter, cursor, size);
    }

    public async listByIds(ids: readonly string[]): Promise<Transaction[]> {
        if (ids.length === 0) {
            return [];
        }
        const rows: Transaction[] = [];
        for (const chunk of chunkOf(ids, INGESTION_CHUNK_SIZE)) {
            rows.push(...(await this.transactions.listByIds(chunk)));
        }
        return rows;
    }

    public async lockCompany(): Promise<void> {
        await this.transactions.lockCompany();
    }

    public async lockByIds(ids: readonly string[]): Promise<Transaction[]> {
        const unique: string[] = [...new Set<string>(ids)].toSorted((left: string, right: string): number => left.localeCompare(right));
        if (unique.length === 0) {
            return [];
        }
        const rows: Transaction[] = [];
        for (const chunk of chunkOf(unique, INGESTION_CHUNK_SIZE)) {
            rows.push(...(await this.transactions.lockByIds(chunk)));
        }
        return rows;
    }

    public async lockByImport(importId: string): Promise<Transaction[]> {
        return this.transactions.lockByImport(importId);
    }

    public async reassignImport(ids: readonly string[], importId: string): Promise<number> {
        let updated: number = 0;
        for (const chunk of chunkOf(ids, INGESTION_CHUNK_SIZE)) {
            updated += await this.transactions.reassignImport(chunk, importId);
        }
        return updated;
    }

    public async totals(filter: TransactionFilter): Promise<TransactionTotals> {
        return this.transactions.totals(filter);
    }

    public async countReal(): Promise<number> {
        return this.transactions.countReal();
    }

    public async hasReal(): Promise<boolean> {
        return this.transactions.hasReal();
    }

    public async hasAnyByAccountExcludingImport(accountId: string, excludedImportId: string): Promise<boolean> {
        return this.transactions.hasAnyByAccountExcludingImport(accountId, excludedImportId);
    }

    public async companyIdsWithRealAcrossTenants(): Promise<string[]> {
        return this.transactions.companyIdsWithRealAcrossTenants();
    }

    public async countSamples(): Promise<number> {
        return this.transactions.countSamples();
    }

    public async removeSamples(): Promise<number> {
        return this.transactions.softDeleteSamples();
    }

    public async countUncategorizedOutgoing(): Promise<number> {
        return this.transactions.countUncategorizedOutgoing();
    }

    public async countUncategorized(filter: UncategorizedFilter): Promise<number> {
        return this.transactions.countUncategorized(filter);
    }

    public async uncategorizedGroups(filter: UncategorizedFilter, examplesPerGroup: number): Promise<UncategorizedGroupRow[]> {
        return this.transactions.uncategorizedGroups(filter, examplesPerGroup);
    }

    public async findUncategorizedOfGroup(match: UncategorizedGroupMatch): Promise<Transaction | null> {
        return this.transactions.findUncategorizedOfGroup(match);
    }

    public async countUncategorizedOutgoingOfImport(importId: string): Promise<number> {
        return this.transactions.countUncategorizedOutgoingOfImport(importId);
    }

    public async statsByAccount(accountIds: readonly string[]): Promise<AccountStats[]> {
        return this.transactions.statsByAccount(accountIds);
    }

    public async monthlyNetByCategory(range: MonthRange): Promise<MonthlyCategoryNet[]> {
        return this.transactions.monthlyNetByCategory(range);
    }

    public async realNetByCategoryBetween(range: DateRange): Promise<CategoryNet[]> {
        return this.transactions.realNetByCategoryBetween(range);
    }

    public async latestRealDateUntil(toDate: string): Promise<string | null> {
        return this.transactions.latestRealDateUntil(toDate);
    }

    public async monthsWithData(range: MonthRange): Promise<string[]> {
        return this.transactions.monthsWithData(range);
    }

    public async countOtherCurrencies(month: string): Promise<number> {
        return this.transactions.countOtherCurrencies(month);
    }

    public async removeByAccounts(accountIds: readonly string[]): Promise<number> {
        return accountIds.length === 0 ? 0 : this.transactions.softDeleteByAccounts(accountIds);
    }

    public async removeByImport(importId: string): Promise<number> {
        return this.transactions.softDeleteByImport(importId);
    }

    public async removeByIds(ids: readonly string[]): Promise<number> {
        let removed: number = 0;
        for (const chunk of chunkOf(ids, INGESTION_CHUNK_SIZE)) {
            removed += await this.transactions.softDeleteByIds(chunk);
        }
        return removed;
    }

    public async releaseAbsorbedByImport(importId: string): Promise<number> {
        return this.transactions.clearAbsorbedByImport(importId);
    }

    public async selectBatch(selection: RowSelection, afterId: string | null, size: number, includeUser: boolean): Promise<Transaction[]> {
        return this.transactions.selectBatch(selection, afterId, size, includeUser);
    }

    public async countSelection(selection: RowSelection, includeUser: boolean): Promise<number> {
        return this.transactions.countSelection(selection, includeUser);
    }

    public async applyOutcome(ids: readonly string[], outcome: CategorizationOutcome): Promise<number> {
        return ids.length === 0 ? 0 : this.transactions.applyOutcome(ids, outcome);
    }

    public async moveCategory(ids: readonly string[], categoryId: string): Promise<number> {
        return ids.length === 0 ? 0 : this.transactions.moveCategory(ids, categoryId);
    }
}

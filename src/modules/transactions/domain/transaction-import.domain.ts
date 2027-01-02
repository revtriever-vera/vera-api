import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { Page } from '../../../shared/pagination/pagination.types';
import { TransactionImportsRepository } from '../repositories/transaction-imports.repository';
import { isInactiveImport } from './import-undo';
import { TransactionImportChangeDomain } from './transaction-import-change.domain';
import { ImportNotFoundError } from './transactions.errors';
import {
    AccountDateRange,
    DateRange,
    FinishImportInput,
    IMPORT_STATUSES,
    MonthImportActivity,
    RecordImportChangeInput,
    RecordImportInput,
    TransactionImport,
    TransactionImportChange,
    TransactionSnapshot
} from './transactions.types';

@Injectable()
export class TransactionImportDomain {
    public constructor(
        private readonly imports: TransactionImportsRepository,
        private readonly changes: TransactionImportChangeDomain
    ) {}

    public async record(input: RecordImportInput): Promise<TransactionImport> {
        return this.imports.create({
            accountId: input.accountId,
            format: input.format,
            channel: input.channel,
            fileName: input.fileName,
            fileSha256: input.fileSha256,
            rows: input.rows,
            periodStart: input.periodStart ?? null,
            periodEnd: input.periodEnd ?? null,
            declaredPeriodStart: input.declaredPeriodStart ?? null,
            declaredPeriodEnd: input.declaredPeriodEnd ?? null,
            ledgerBalanceMinor: input.ledgerBalanceMinor ?? null,
            ledgerBalanceDate: input.ledgerBalanceDate ?? null,
            isSample: input.isSample ?? false,
            status: IMPORT_STATUSES.processing,
            createdAccount: input.createdAccount ?? false,
            filledNumberLast4: input.filledNumberLast4 ?? null
        });
    }

    @UsingTransaction()
    public async finish(id: string, input: FinishImportInput): Promise<TransactionImport> {
        const finished: TransactionImport | null = await this.imports.finish(id, {
            inserted: input.inserted,
            duplicates: input.duplicates,
            rejected: input.rejected,
            status: input.status ?? IMPORT_STATUSES.completed
        });
        if (finished === null) {
            throw new ImportNotFoundError(id);
        }
        return finished;
    }

    public async require(id: string): Promise<TransactionImport> {
        const found: TransactionImport | null = await this.imports.findById(id);
        if (found === null) {
            throw new ImportNotFoundError(id);
        }
        return found;
    }

    public async requireOpen(id: string): Promise<TransactionImport> {
        const found: TransactionImport = await this.require(id);
        if (isInactiveImport(found.status)) {
            throw new ImportNotFoundError(id);
        }
        return found;
    }

    public async markUndone(id: string): Promise<TransactionImport> {
        const undone: TransactionImport | null = await this.imports.markUndone(id);
        if (undone === null) {
            throw new ImportNotFoundError(id);
        }
        return undone;
    }

    public async page(page: number, pageSize: number): Promise<Page<TransactionImport>> {
        return this.imports.page(page, pageSize);
    }

    public async findCompletedByHash(fileSha256: string): Promise<TransactionImport | null> {
        return this.imports.findCompletedByHash(fileSha256);
    }

    public async declaredPeriods(month: string): Promise<AccountDateRange[]> {
        return this.imports.declaredPeriods(month);
    }

    public async monthActivity(month: string): Promise<MonthImportActivity> {
        return this.imports.monthActivity(month);
    }

    public async latestUndos(months: readonly string[]): Promise<Record<string, Date | null>> {
        return months.length === 0 ? {} : this.imports.latestUndos(months);
    }

    public async periodsByIds(ids: readonly string[]): Promise<Map<string, DateRange>> {
        return ids.length === 0 ? new Map<string, DateRange>() : this.imports.findPeriodsByIds(ids);
    }

    public async countCompleted(): Promise<number> {
        return this.imports.countCompleted();
    }

    public async listActiveIdsByAccount(accountId: string): Promise<string[]> {
        return this.imports.listActiveIdsByAccount(accountId);
    }

    public async hasActiveByAccountExcluding(accountId: string, excludedIds: readonly string[]): Promise<boolean> {
        return this.imports.hasActiveByAccountExcluding(accountId, excludedIds);
    }

    public async findEarliestActiveExcluding(accountId: string, excludedIds: readonly string[]): Promise<TransactionImport | null> {
        return this.imports.findEarliestActiveExcluding(accountId, excludedIds);
    }

    public async findEarliestActiveAfter(accountId: string, createdAt: Date, afterId: string): Promise<TransactionImport | null> {
        return this.imports.findEarliestActiveAfter(accountId, createdAt, afterId);
    }

    public async markCreatedAccount(id: string): Promise<void> {
        await this.imports.markCreatedAccount(id);
    }

    public async setFilledNumberLast4IfEmpty(id: string, numberLast4: string): Promise<void> {
        await this.imports.setFilledNumberLast4IfEmpty(id, numberLast4);
    }

    public async receiveHandedOverRows(id: string, count: number): Promise<void> {
        await this.imports.receiveHandedOverRows(id, count);
    }

    public async listRealPage(offset: number, size: number): Promise<TransactionImport[]> {
        return this.imports.listRealPage(offset, size);
    }

    public async removeSamples(): Promise<number> {
        const removed: TransactionImport[] = await this.imports.softDeleteSamples();
        await this.changes.removeByImports(removed.map((item: TransactionImport): string => item.id));
        return removed.length;
    }

    public async removeByAccounts(accountIds: readonly string[]): Promise<void> {
        if (accountIds.length === 0) {
            return;
        }
        const removed: TransactionImport[] = await this.imports.softDeleteByAccounts(accountIds);
        await this.changes.removeByImports(removed.map((item: TransactionImport): string => item.id));
    }

    public async recordChanges(entries: readonly RecordImportChangeInput[]): Promise<void> {
        await this.changes.recordMany(entries);
    }

    public async listChangesByImport(importId: string): Promise<TransactionImportChange[]> {
        return this.changes.listByImport(importId);
    }

    public async listChangesByTransactionIds(transactionIds: readonly string[]): Promise<TransactionImportChange[]> {
        return this.changes.listByTransactionIds(transactionIds);
    }

    public async findChangeLinksByExternalIds(externalIds: readonly string[]): Promise<TransactionImportChange[]> {
        return this.changes.findLinksByExternalIds(externalIds);
    }

    public async listChangesPage(offset: number, size: number): Promise<TransactionImportChange[]> {
        return this.changes.listPage(offset, size);
    }

    public async updateChangeBeforeState(id: string, beforeState: TransactionSnapshot, categoryUpdated?: boolean): Promise<void> {
        await this.changes.updateBeforeState(id, beforeState, categoryUpdated);
    }

    public async promoteChangeToUpdated(id: string, beforeState: TransactionSnapshot, categoryUpdated: boolean): Promise<void> {
        await this.changes.promoteToUpdated(id, beforeState, categoryUpdated);
    }

    public async markChangeAsIdentity(id: string): Promise<void> {
        await this.changes.markAsIdentity(id);
    }

    public async removeChangesByIds(ids: readonly string[]): Promise<number> {
        return this.changes.removeByIds(ids);
    }

    public async removeChangesByImport(importId: string): Promise<number> {
        return this.changes.removeByImports([importId]);
    }
}

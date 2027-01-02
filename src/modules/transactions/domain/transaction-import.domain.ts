import { Injectable } from '@nestjs/common';
import { Page } from '../../../shared/pagination/pagination.types';
import { TransactionImportsRepository } from '../repositories/transaction-imports.repository';
import { ImportNotFoundError } from './transactions.errors';
import {
    AccountDateRange,
    DateRange,
    FinishImportInput,
    IMPORT_STATUSES,
    RecordImportInput,
    TransactionImport
} from './transactions.types';

@Injectable()
export class TransactionImportDomain {
    public constructor(private readonly imports: TransactionImportsRepository) {}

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
            status: IMPORT_STATUSES.processing
        });
    }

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

    public async listRealPage(offset: number, size: number): Promise<TransactionImport[]> {
        return this.imports.listRealPage(offset, size);
    }

    public async removeSamples(): Promise<number> {
        return (await this.imports.softDeleteSamples()).length;
    }

    public async removeByAccounts(accountIds: readonly string[]): Promise<void> {
        if (accountIds.length > 0) {
            await this.imports.softDeleteByAccounts(accountIds);
        }
    }
}

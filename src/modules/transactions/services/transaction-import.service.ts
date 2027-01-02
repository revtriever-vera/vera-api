import { Injectable } from '@nestjs/common';
import { Page } from '../../../shared/pagination/pagination.types';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { toImportView } from '../domain/transaction.mapper';
import {
    AccountDateRange,
    FinishImportInput,
    IMPORT_LIST_PAGE_SIZE,
    ImportView,
    MonthImportActivity,
    RecordImportInput,
    TransactionImport,
    UndoImportResult
} from '../domain/transactions.types';
import { ReplacementFile, TransactionImportUndoService } from './transaction-import-undo.service';

export type { FinishImportInput, ImportView, MonthImportActivity, RecordImportInput, UndoImportResult };
export type { ImportChannel } from '../domain/transactions.types';
export { IMPORT_CHANNELS } from '../domain/transactions.types';

@Injectable()
export class TransactionImportService {
    public constructor(
        private readonly imports: TransactionImportDomain,
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly undoService: TransactionImportUndoService
    ) {}

    public async record(input: RecordImportInput): Promise<ImportView> {
        await this.accounts.require(input.accountId);
        return toImportView(await this.imports.record(input));
    }

    public async finish(id: string, counts: FinishImportInput): Promise<ImportView> {
        return toImportView(await this.imports.finish(id, counts));
    }

    public async undo(id: string): Promise<UndoImportResult> {
        return this.undoService.undo(id);
    }

    public async undoForReplacement(id: string, file: ReplacementFile): Promise<UndoImportResult> {
        return this.undoService.undoForReplacement(id, file);
    }

    public async find(id: string): Promise<ImportView> {
        return toImportView(await this.imports.require(id));
    }

    public async findCompletedByHash(fileSha256: string): Promise<ImportView | null> {
        const found: TransactionImport | null = await this.imports.findCompletedByHash(fileSha256);
        return found === null ? null : toImportView(found);
    }

    public async list(page: number, pageSize: number = IMPORT_LIST_PAGE_SIZE): Promise<Page<ImportView>> {
        const result: Page<TransactionImport> = await this.imports.page(page, pageSize);
        return { data: result.data.map((row: TransactionImport): ImportView => toImportView(row)), pagination: result.pagination };
    }

    public async declaredPeriods(month: string): Promise<AccountDateRange[]> {
        return this.imports.declaredPeriods(month);
    }

    public async monthActivity(month: string): Promise<MonthImportActivity> {
        return this.imports.monthActivity(month);
    }

    public async latestUndos(months: readonly string[]): Promise<Record<string, Date | null>> {
        return this.imports.latestUndos(months);
    }

    public async countCompleted(): Promise<number> {
        return this.imports.countCompleted();
    }

    public async countUncategorizedOutgoing(importId: string): Promise<number> {
        return this.transactions.countUncategorizedOutgoingOfImport(importId);
    }
}

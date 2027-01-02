import { Injectable } from '@nestjs/common';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { ExportCursor, TransactionDomain } from '../domain/transaction.domain';
import { toAccountSource, toDateString, toSource } from '../domain/transaction.mapper';
import {
    AccountSource,
    EXPORT_PAGE_SIZE,
    FinancialAccount,
    PublicTransactionSource,
    Transaction,
    TransactionFilter,
    TransactionImport,
    TransactionImportChange,
    TransactionSnapshot
} from '../domain/transactions.types';

export const TRANSACTIONS_EXPORT_AREA: string = 'transactions';

const FIRST_DAY: string = '1900-01-01';
const LAST_DAY: string = '2999-12-31';

export interface FinancialAccountExport {
    readonly name: string;
    readonly kind: string;
    readonly institutionName: string | null;
    readonly numberLast4: string | null;
    readonly currency: string;
    readonly source: AccountSource;
}

export interface TransactionExport {
    readonly date: string;
    readonly amountMinor: number;
    readonly currency: string;
    readonly description: string;
    readonly counterpartyName: string | null;
    readonly category: string | null;
    readonly categorySource: string;
    readonly account: string;
    readonly source: PublicTransactionSource;
    readonly installment: { readonly number: number; readonly total: number } | null;
}

export interface TransactionImportExport {
    readonly declaredPeriodStart: string | null;
    readonly declaredPeriodEnd: string | null;
    readonly ledgerBalanceMinor: number | null;
    readonly ledgerBalanceDate: string | null;
    readonly currency: string | null;
    readonly format: string;
    readonly fileName: string;
    readonly rows: number;
    readonly inserted: number;
    readonly duplicates: number;
    readonly createdAt: string;
    readonly status: string;
}

export interface TransactionImportChangeSnapshotExport {
    readonly date: string;
    readonly amountMinor: number;
    readonly description: string;
    readonly counterpartyName: string | null;
    readonly category: string | null;
    readonly categorySource: string;
    readonly source: PublicTransactionSource;
    readonly installment: { readonly number: number; readonly total: number } | null;
}

export interface TransactionImportChangeExport {
    readonly importFileName: string;
    readonly kind: string;
    readonly categoryUpdated: boolean;
    readonly beforeState: TransactionImportChangeSnapshotExport;
    readonly afterState: TransactionImportChangeSnapshotExport;
    readonly createdAt: string;
}

export interface TransactionsExport {
    readonly accounts: FinancialAccountExport[];
    readonly transactions: TransactionExport[];
    readonly imports: TransactionImportExport[];
    readonly importChanges: TransactionImportChangeExport[];
}

@Injectable()
export class TransactionsAccountExporter extends AccountDataExporterPort {
    public readonly area: string = TRANSACTIONS_EXPORT_AREA;

    public constructor(
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly imports: TransactionImportDomain,
        private readonly categories: CategoryReaderService
    ) {
        super();
    }

    public async exportAll(): Promise<TransactionsExport> {
        const accounts: FinancialAccount[] = (await this.accounts.listAll()).filter(
            (account: FinancialAccount): boolean => !account.isSample
        );
        const byId: ReadonlyMap<string, FinancialAccount> = new Map(
            accounts.map((account: FinancialAccount): [string, FinancialAccount] => [account.id, account])
        );
        const keys: ReadonlyMap<string, string> = await this.categoryKeys();
        const realImports: TransactionImport[] = await this.allRealImports();
        return {
            accounts: accounts.map((account: FinancialAccount): FinancialAccountExport => this.accountOf(account)),
            transactions: await this.allTransactions(byId, keys),
            imports: realImports.map((item: TransactionImport): TransactionImportExport =>
                this.importOf(item, byId.get(item.accountId)?.currency ?? null)
            ),
            importChanges: await this.allImportChanges(realImports, keys)
        };
    }

    private async categoryKeys(): Promise<ReadonlyMap<string, string>> {
        const categories: readonly SpendingCategory[] = await this.categories.listForCompany();
        return new Map<string, string>(
            categories.flatMap((category: SpendingCategory): [string, string][] => {
                const key: string | null = category.systemKey ?? category.name;
                return key === null ? [] : [[category.id, key]];
            })
        );
    }

    private async allTransactions(
        accounts: ReadonlyMap<string, FinancialAccount>,
        keys: ReadonlyMap<string, string>
    ): Promise<TransactionExport[]> {
        const filter: TransactionFilter = { fromDate: FIRST_DAY, toDate: LAST_DAY, excludeSamples: true };
        const exported: TransactionExport[] = [];
        let cursor: ExportCursor | null = null;
        let page: Transaction[] = await this.transactions.listAfter(filter, cursor, EXPORT_PAGE_SIZE);
        while (page.length > 0) {
            exported.push(
                ...page.map((row: Transaction): TransactionExport => this.transactionOf(row, accounts.get(row.accountId)?.name ?? '', keys))
            );
            const last: Transaction | undefined = page.at(-1);
            cursor = last === undefined ? null : { date: toDateString(last.date), id: last.id };
            page = page.length < EXPORT_PAGE_SIZE ? [] : await this.transactions.listAfter(filter, cursor, EXPORT_PAGE_SIZE);
        }
        return exported;
    }

    private async allRealImports(): Promise<TransactionImport[]> {
        const rows: TransactionImport[] = [];
        let page: TransactionImport[] = await this.imports.listRealPage(0, EXPORT_PAGE_SIZE);
        while (page.length > 0) {
            rows.push(...page);
            page = page.length < EXPORT_PAGE_SIZE ? [] : await this.imports.listRealPage(rows.length, EXPORT_PAGE_SIZE);
        }
        return rows;
    }

    private async allImportChanges(
        realImports: readonly TransactionImport[],
        keys: ReadonlyMap<string, string>
    ): Promise<TransactionImportChangeExport[]> {
        const importFiles: ReadonlyMap<string, string> = new Map(
            realImports.map((item: TransactionImport): [string, string] => [item.id, item.fileName])
        );
        const exported: TransactionImportChangeExport[] = [];
        let offset: number = 0;
        let page: TransactionImportChange[] = await this.imports.listChangesPage(offset, EXPORT_PAGE_SIZE);
        while (page.length > 0) {
            exported.push(...this.mapChanges(page, importFiles, keys));
            offset += page.length;
            page = page.length < EXPORT_PAGE_SIZE ? [] : await this.imports.listChangesPage(offset, EXPORT_PAGE_SIZE);
        }
        return exported;
    }

    private mapChanges(
        changes: readonly TransactionImportChange[],
        importFiles: ReadonlyMap<string, string>,
        keys: ReadonlyMap<string, string>
    ): TransactionImportChangeExport[] {
        return changes.flatMap((change: TransactionImportChange): TransactionImportChangeExport[] => {
            const importFileName: string | undefined = importFiles.get(change.importId);
            return importFileName === undefined ? [] : [this.changeOf(change, importFileName, keys)];
        });
    }

    private accountOf(account: FinancialAccount): FinancialAccountExport {
        return {
            name: account.name,
            kind: account.kind,
            institutionName: account.institutionName,
            numberLast4: account.numberLast4,
            currency: account.currency,
            source: toAccountSource(account.provider)
        };
    }

    private transactionOf(row: Transaction, account: string, keys: ReadonlyMap<string, string>): TransactionExport {
        const hasInstallment: boolean = row.installmentNumber !== null && row.installmentTotal !== null;
        return {
            date: toDateString(row.date),
            amountMinor: Number(row.amountMinor),
            currency: row.currency,
            description: row.description,
            counterpartyName: row.counterpartyName,
            category: row.categoryId === null ? null : (keys.get(row.categoryId) ?? null),
            categorySource: row.categorySource,
            account,
            source: toSource(row.source),
            installment: hasInstallment ? { number: row.installmentNumber ?? 0, total: row.installmentTotal ?? 0 } : null
        };
    }

    private importOf(item: TransactionImport, currency: string | null): TransactionImportExport {
        return {
            format: item.format,
            currency,
            declaredPeriodStart: item.declaredPeriodStart === null ? null : toDateString(item.declaredPeriodStart),
            declaredPeriodEnd: item.declaredPeriodEnd === null ? null : toDateString(item.declaredPeriodEnd),
            ledgerBalanceMinor: item.ledgerBalanceMinor === null ? null : Number(item.ledgerBalanceMinor),
            ledgerBalanceDate: item.ledgerBalanceDate === null ? null : toDateString(item.ledgerBalanceDate),
            fileName: item.fileName,
            rows: item.rows,
            inserted: item.inserted,
            duplicates: item.duplicates,
            createdAt: item.createdAt.toISOString(),
            status: item.status
        };
    }

    private changeOf(
        change: TransactionImportChange,
        importFileName: string,
        keys: ReadonlyMap<string, string>
    ): TransactionImportChangeExport {
        return {
            importFileName,
            kind: change.kind,
            categoryUpdated: change.categoryUpdated,
            beforeState: this.snapshotOf(change.beforeState, keys),
            afterState: this.snapshotOf(change.afterState, keys),
            createdAt: change.createdAt.toISOString()
        };
    }

    private snapshotOf(snapshot: TransactionSnapshot, keys: ReadonlyMap<string, string>): TransactionImportChangeSnapshotExport {
        const hasInstallment: boolean = snapshot.installmentNumber !== null && snapshot.installmentTotal !== null;
        return {
            date: snapshot.date,
            amountMinor: snapshot.amountMinor,
            description: snapshot.description,
            counterpartyName: snapshot.counterpartyName,
            category: snapshot.categoryId === null ? null : (keys.get(snapshot.categoryId) ?? null),
            categorySource: snapshot.categorySource,
            source: toSource(snapshot.source),
            installment: hasInstallment ? { number: snapshot.installmentNumber ?? 0, total: snapshot.installmentTotal ?? 0 } : null
        };
    }
}

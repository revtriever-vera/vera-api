import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { AccountManagedByConnectionError } from '../domain/transactions.errors';
import { CreateFileAccountInput, FinancialAccount, UpsertProviderAccountInput } from '../domain/transactions.types';

import { TransactionsChangedService } from './transactions-changed.service';

export type { CreateFileAccountInput, FinancialAccount, UpsertProviderAccountInput };

export interface Last4Reservation {
    readonly numberLast4: string;
    readonly priorImportIds: readonly string[];
}

export interface ReservedLast4 {
    readonly account: FinancialAccount;
    readonly reservation: Last4Reservation | null;
}

@Injectable()
export class FinancialAccountService {
    public constructor(
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly imports: TransactionImportDomain,
        private readonly changed: TransactionsChangedService
    ) {}

    public async upsertProviderAccount(input: UpsertProviderAccountInput): Promise<FinancialAccount> {
        return this.accounts.upsertProvider(input);
    }

    public async createFileAccount(input: CreateFileAccountInput): Promise<FinancialAccount> {
        return this.accounts.createFile(input);
    }

    public async reserveNumberLast4(id: string, numberLast4: string): Promise<ReservedLast4> {
        const priorImportIds: string[] = await this.imports.listActiveIdsByAccount(id);
        const updated: FinancialAccount | null = await this.accounts.fillNumberLast4IfEmpty(id, numberLast4);
        if (updated === null) {
            return { account: await this.accounts.require(id), reservation: null };
        }
        return { account: updated, reservation: { numberLast4, priorImportIds } };
    }

    @UsingTransaction()
    public async releaseNumberLast4(id: string, reservation: Last4Reservation, failedImportId: string): Promise<boolean> {
        await this.accounts.lockCompany();
        const excludedIds: string[] = [...reservation.priorImportIds, failedImportId];
        if (await this.imports.hasActiveByAccountExcluding(id, excludedIds)) {
            return false;
        }
        return this.accounts.clearNumberLast4If(id, reservation.numberLast4);
    }

    @UsingTransaction()
    public async withAccountLock<T>(operation: () => Promise<T>): Promise<T> {
        await this.accounts.lockCompany();
        return operation();
    }

    public async list(): Promise<FinancialAccount[]> {
        return this.accounts.listAll();
    }

    public async requireById(id: string): Promise<FinancialAccount> {
        return this.accounts.require(id);
    }

    public async findByIds(ids: readonly string[]): Promise<FinancialAccount[]> {
        return this.accounts.findByIds(ids);
    }

    @UsingTransaction()
    public async removeProviderAccounts(ids: readonly string[]): Promise<number> {
        const owned: FinancialAccount[] = (await this.accounts.findByIds(ids)).filter(
            (account: FinancialAccount): boolean => account.provider !== null
        );
        return this.purge(owned.map((account: FinancialAccount): string => account.id));
    }

    @UsingTransaction()
    public async removeFileAccount(id: string): Promise<void> {
        const account: FinancialAccount = await this.accounts.require(id);
        if (account.provider !== null) {
            throw new AccountManagedByConnectionError(id);
        }
        await this.purge([id]);
    }

    @UsingTransaction()
    public async removeFileAccountIfUnused(id: string, failedImportId: string): Promise<boolean> {
        await this.accounts.lockCompany();
        const account: FinancialAccount | null = await this.accounts.find(id);
        if (account === null) {
            await this.imports.removeByAccounts([id]);
            return false;
        }
        if (account.provider !== null) {
            throw new AccountManagedByConnectionError(id);
        }
        if (await this.imports.hasActiveByAccountExcluding(id, [failedImportId])) {
            return false;
        }
        if (await this.transactions.hasAnyByAccountExcludingImport(id, failedImportId)) {
            return false;
        }
        await this.purge([id]);
        return true;
    }

    private async purge(ids: readonly string[]): Promise<number> {
        await this.transactions.removeByAccounts(ids);
        await this.imports.removeByAccounts(ids);
        const removed: number = (await this.accounts.removeMany(ids)).length;
        if (removed > 0) {
            await this.changed.notify();
        }
        return removed;
    }
}

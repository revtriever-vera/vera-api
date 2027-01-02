import { Injectable } from '@nestjs/common';
import { FinancialAccountsRepository } from '../repositories/financial-accounts.repository';
import { AccountNotFoundError, TransactionLimitReachedError } from './transactions.errors';
import {
    ACCOUNT_KINDS,
    CashAccountInput,
    CreateFileAccountInput,
    FinancialAccount,
    MAX_ACCOUNTS_PER_COMPANY,
    UpsertProviderAccountInput
} from './transactions.types';

@Injectable()
export class FinancialAccountDomain {
    public constructor(private readonly accounts: FinancialAccountsRepository) {}

    public async createFile(input: CreateFileAccountInput): Promise<FinancialAccount> {
        await this.assertRoom();
        return this.accounts.create({
            kind: input.kind,
            name: input.name,
            institutionName: input.institutionName ?? null,
            numberLast4: input.numberLast4 ?? null,
            currency: input.currency,
            isSample: input.isSample ?? false
        });
    }

    public async upsertProvider(input: UpsertProviderAccountInput): Promise<FinancialAccount> {
        if ((await this.accounts.findByProvider(input.provider, input.externalId)) === null) {
            await this.assertRoom();
        }
        return this.accounts.upsertProvider({
            kind: input.kind,
            name: input.name,
            institutionName: input.institutionName ?? null,
            institutionLogoUrl: input.institutionLogoUrl ?? null,
            numberLast4: input.numberLast4 ?? null,
            currency: input.currency,
            provider: input.provider,
            externalId: input.externalId,
            isSample: input.isSample ?? false
        });
    }

    public async ensureCash(input: CashAccountInput): Promise<FinancialAccount> {
        const existing: FinancialAccount | null = await this.accounts.findCash();
        if (existing !== null) {
            return existing;
        }
        await this.assertRoom();
        await this.accounts.insertCashIfAbsent({ name: input.name, currency: input.currency });
        const created: FinancialAccount | null = await this.accounts.findCash();
        if (created === null) {
            throw new AccountNotFoundError(ACCOUNT_KINDS.cash);
        }
        return created;
    }

    public async find(id: string): Promise<FinancialAccount | null> {
        return this.accounts.findById(id);
    }

    public async require(id: string): Promise<FinancialAccount> {
        const account: FinancialAccount | null = await this.accounts.findById(id);
        if (account === null) {
            throw new AccountNotFoundError(id);
        }
        return account;
    }

    public async lockCompany(): Promise<void> {
        await this.accounts.lockCompany();
    }

    public async lock(id: string): Promise<FinancialAccount> {
        const account: FinancialAccount | null = await this.accounts.lockById(id);
        if (account === null) {
            throw new AccountNotFoundError(id);
        }
        return account;
    }

    public async lockIfActive(id: string): Promise<FinancialAccount | null> {
        return this.accounts.lockById(id);
    }

    public async fillNumberLast4IfEmpty(id: string, numberLast4: string): Promise<FinancialAccount | null> {
        return this.accounts.fillNumberLast4(id, numberLast4);
    }

    public async clearNumberLast4If(id: string, numberLast4: string): Promise<boolean> {
        return this.accounts.clearNumberLast4If(id, numberLast4);
    }

    public async findByIds(ids: readonly string[]): Promise<FinancialAccount[]> {
        return this.accounts.findByIds(ids);
    }

    public async listAll(): Promise<FinancialAccount[]> {
        return this.accounts.listAll();
    }

    public async rename(id: string, name: string): Promise<FinancialAccount> {
        const renamed: FinancialAccount | null = await this.accounts.rename(id, name);
        if (renamed === null) {
            throw new AccountNotFoundError(id);
        }
        return renamed;
    }

    public async promoteToReal(ids: readonly string[]): Promise<number> {
        return ids.length === 0 ? 0 : (await this.accounts.markReal(ids)).length;
    }

    public async removeMany(ids: readonly string[]): Promise<FinancialAccount[]> {
        return ids.length === 0 ? [] : this.accounts.softDeleteMany(ids);
    }

    private async assertRoom(): Promise<void> {
        if ((await this.accounts.countActive()) >= MAX_ACCOUNTS_PER_COMPANY) {
            throw new TransactionLimitReachedError(MAX_ACCOUNTS_PER_COMPANY);
        }
    }
}

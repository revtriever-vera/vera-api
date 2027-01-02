import { Injectable } from '@nestjs/common';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { toAccountView } from '../domain/transaction.mapper';
import { ACCOUNT_KINDS, AccountStats, AccountView, FinancialAccount } from '../domain/transactions.types';
import { FinancialAccountService } from '../services/financial-account.service';
import { InstitutionLogoImage, InstitutionLogoService } from '../services/institution-logo.service';

@Injectable()
export class AccountApplication {
    public constructor(
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly accountService: FinancialAccountService,
        private readonly logos: InstitutionLogoService
    ) {}

    public async list(): Promise<{ accounts: AccountView[] }> {
        const accounts: FinancialAccount[] = await this.accounts.listAll();
        const stats: AccountStats[] = await this.transactions.statsByAccount(
            accounts.map((account: FinancialAccount): string => account.id)
        );
        const byAccount: Map<string, AccountStats> = new Map<string, AccountStats>(
            stats.map((entry: AccountStats): [string, AccountStats] => [entry.accountId, entry])
        );
        return {
            accounts: accounts.map((account: FinancialAccount): AccountView =>
                toAccountView(account, byAccount.get(account.id), this.logoPathOf(account))
            )
        };
    }

    public async rename(id: string, name: string): Promise<AccountView> {
        const renamed: FinancialAccount = await this.accounts.rename(id, name);
        const [stats] = await this.transactions.statsByAccount([id]);
        return toAccountView(renamed, stats, this.logoPathOf(renamed));
    }

    public async remove(id: string): Promise<void> {
        await this.accountService.removeFileAccount(id);
    }

    public async logo(token: string): Promise<InstitutionLogoImage> {
        return this.logos.load(token);
    }

    private logoPathOf(account: FinancialAccount): string | null {
        if (account.kind === ACCOUNT_KINDS.cash) {
            return null;
        }
        return this.logos.pathFor(account.institutionLogoUrl, account.institutionName ?? account.name);
    }
}

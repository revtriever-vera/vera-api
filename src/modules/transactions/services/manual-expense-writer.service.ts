import { Injectable } from '@nestjs/common';
import { AppLocale } from '../../../shared/i18n/locale';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { manualExternalIdOf } from '../domain/manual-expense';
import { cashAccountName } from '../domain/manual-expense-texts';
import { TransactionDomain } from '../domain/transaction.domain';
import { TransactionNotFoundError } from '../domain/transactions.errors';
import { BASE_CURRENCY, FinancialAccount, IncomingTransaction, TRANSACTION_SOURCES, Transaction } from '../domain/transactions.types';
import { ManualExpensePayload } from '../validation/manual-expense.schemas';
import { TransactionIngestionService } from './transaction-ingestion.service';

@Injectable()
export class ManualExpenseWriterService {
    public constructor(
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly ingestion: TransactionIngestionService
    ) {}

    public async write(expense: ManualExpensePayload, locale: AppLocale): Promise<Transaction> {
        const account: FinancialAccount = await this.accounts.ensureCash({ name: cashAccountName(locale), currency: BASE_CURRENCY });
        await this.ingestion.ingest({ accountId: account.id, source: TRANSACTION_SOURCES.manual, items: [this.itemOf(expense, account)] });
        const externalId: string = manualExternalIdOf(expense.proposalId);
        const [recorded] = await this.transactions.findByExternalIds(account.id, [externalId]);
        if (recorded === undefined) {
            throw new TransactionNotFoundError(externalId);
        }
        return recorded;
    }

    private itemOf(expense: ManualExpensePayload, account: FinancialAccount): IncomingTransaction {
        return {
            externalId: manualExternalIdOf(expense.proposalId),
            date: expense.date,
            amountMinor: -expense.amountMinor,
            currency: account.currency,
            description: expense.description,
            categoryId: expense.categoryId
        };
    }
}

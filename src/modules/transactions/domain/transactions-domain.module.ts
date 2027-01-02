import { Module } from '@nestjs/common';
import { TransactionsRepositoryModule } from '../repositories/transactions-repository.module';
import { FinancialAccountDomain } from './financial-account.domain';
import { TransactionImportChangeDomain } from './transaction-import-change.domain';
import { TransactionImportDomain } from './transaction-import.domain';
import { TransactionDomain } from './transaction.domain';

@Module({
    imports: [TransactionsRepositoryModule],
    providers: [FinancialAccountDomain, TransactionDomain, TransactionImportChangeDomain, TransactionImportDomain],
    exports: [FinancialAccountDomain, TransactionDomain, TransactionImportChangeDomain, TransactionImportDomain]
})
export class TransactionsDomainModule {}

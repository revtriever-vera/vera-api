import { TransactionsBroughtFact, UncategorizedTransactionsFact } from '../services/transactions-pending.facts';
import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ContextModule } from '../../../core/context/context.module';
import { CryptoModule } from '../../../core/crypto/crypto.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { IssuersServicesModule } from '../../issuers/services/issuers-services.module';
import { SpendingCategoriesApplicationModule } from '../../spending-categories/application/spending-categories-application.module';
import { TransactionsDomainModule } from '../domain/transactions-domain.module';
import { FinancialAccountService } from '../services/financial-account.service';
import { InstitutionLogoService } from '../services/institution-logo.service';
import { SpendingDatasetService } from '../services/spending-dataset.service';
import { SpendingSampleDatasetService } from '../services/spending-sample-dataset.service';
import { SpendingSampleDataService } from '../services/spending-sample-data.service';
import { TransactionAssistantService } from '../services/transaction-assistant.service';
import { TransactionCategorizeExecutor, TransactionCategorizeTool } from '../services/transaction-assistant.tools';
import { ManualExpenseGateService } from '../services/manual-expense-gate.service';
import { ManualExpenseService } from '../services/manual-expense.service';
import { TransactionCreateExecutor, TransactionCreateTool } from '../services/manual-expense.tools';
import { TransactionRecategorizeRevertService } from '../services/transaction-recategorize-revert.service';
import { TransactionRecategorizeService } from '../services/transaction-recategorize.service';
import { TransactionRemovalService } from '../services/transaction-removal.service';
import { TransactionsAccountExporter } from '../services/transactions-account.exporter';
import { TransactionsAccountPresence } from '../services/transactions-account.presence';
import { TransactionAggregatesService } from '../services/transaction-aggregates.service';
import { TransactionFingerprintService } from '../services/transaction-fingerprint.service';
import { TransactionImportUndoService } from '../services/transaction-import-undo.service';
import { TransactionImportService } from '../services/transaction-import.service';
import { TransactionIngestionService } from '../services/transaction-ingestion.service';
import { TransactionPreparerService } from '../services/transaction-preparer.service';
import { TransactionReaderService } from '../services/transaction-reader.service';
import { TransactionsChangedService } from '../services/transactions-changed.service';
import { TransactionsLogService } from '../services/transactions-log.service';
import { TransactionsMetricsService } from '../services/transactions-metrics.service';
import { TransactionsRecategorizationDriver } from '../services/transactions-recategorization.driver';
import { TransactionViewService } from '../services/transaction-view.service';
import { TransactionsRecurringService } from '../services/transactions-recurring.service';
import { AccountApplication } from './account.application';
import { TransactionListApplication } from './transaction-list.application';
import { TransactionWriteApplication } from './transaction-write.application';

@Module({
    imports: [
        TransactionsDomainModule,
        SpendingCategoriesApplicationModule,
        IdentityApplicationModule,
        IssuersServicesModule,
        CryptoModule,
        ContextModule,
        ObservabilityModule,
        DiscoveryModule
    ],
    providers: [
        TransactionsBroughtFact,
        UncategorizedTransactionsFact,
        TransactionListApplication,
        TransactionWriteApplication,
        TransactionRecategorizeService,
        TransactionRecategorizeRevertService,
        TransactionRemovalService,
        TransactionAssistantService,
        TransactionCategorizeTool,
        TransactionCategorizeExecutor,
        ManualExpenseGateService,
        ManualExpenseService,
        TransactionCreateTool,
        TransactionCreateExecutor,
        AccountApplication,
        TransactionsLogService,
        TransactionsMetricsService,
        TransactionsChangedService,
        TransactionsRecategorizationDriver,
        TransactionsRecurringService,
        TransactionViewService,
        TransactionIngestionService,
        TransactionPreparerService,
        FinancialAccountService,
        InstitutionLogoService,
        TransactionImportUndoService,
        TransactionImportService,
        TransactionAggregatesService,
        TransactionReaderService,
        TransactionFingerprintService,
        SpendingDatasetService,
        SpendingSampleDatasetService,
        TransactionsAccountExporter,
        TransactionsAccountPresence,
        SpendingSampleDataService
    ],
    exports: [
        TransactionListApplication,
        TransactionWriteApplication,
        AccountApplication,
        TransactionIngestionService,
        FinancialAccountService,
        InstitutionLogoService,
        TransactionImportService,
        TransactionAggregatesService,
        TransactionReaderService,
        TransactionFingerprintService,
        SpendingDatasetService
    ]
})
export class TransactionsApplicationModule {}

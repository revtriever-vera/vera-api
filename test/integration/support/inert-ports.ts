import { TestingModuleBuilder } from '@nestjs/testing';
import { AiConsentEraser } from '../../../src/modules/ai-assistant/services/ai-consent.eraser';
import { AiConsentExporter } from '../../../src/modules/ai-assistant/services/ai-consent.exporter';
import { FixedIncomeSampleApplication } from '../../../src/modules/fixed-income/application/fixed-income-sample.application';
import { FixedIncomeAccountExporter } from '../../../src/modules/fixed-income/services/fixed-income-account.exporter';
import { AllocationAccountExporter } from '../../../src/modules/allocation/services/allocation-account.exporter';
import { AllocationTargetSummary } from '../../../src/modules/allocation/services/allocation-target.summary';
import { PortfolioOnboardingSummary } from '../../../src/modules/portfolio/services/portfolio-onboarding.summary';
import { PositionsAccountExporter } from '../../../src/modules/positions/services/positions-account.exporter';
import { SpendingCategoriesAccountExporter } from '../../../src/modules/spending-categories/services/spending-categories-account.exporter';
import { BankConnectionsAccountPresence } from '../../../src/modules/bank-connections/services/bank-connections-account.presence';
import { BankConnectionsExporter } from '../../../src/modules/bank-connections/services/bank-connections.exporter';
import { PluggyCredentialsEraser } from '../../../src/modules/bank-connections/services/pluggy-credentials.eraser';
import { BanksOnboardingSummary } from '../../../src/modules/bank-connections/services/banks-onboarding.summary';
import { GoalsAccountPresence } from '../../../src/modules/goals/services/goals-account.presence';
import { GoalsSampleDataService } from '../../../src/modules/goals/services/goals-sample-data.service';
import { NetWorthAccountPresence } from '../../../src/modules/net-worth/services/net-worth-account.presence';
import { BillingSubscriptionAccountPresence } from '../../../src/modules/billing/services/billing-subscription-account.presence';
import { PortfolioWatchAccountPresence } from '../../../src/modules/portfolio-watch/services/portfolio-watch-account.presence';
import { PositionsAccountPresence } from '../../../src/modules/positions/services/positions-account.presence';
import { RecurringAccountExporter } from '../../../src/modules/recurring/services/recurring-account.exporter';
import { RecurringSampleDataService } from '../../../src/modules/recurring/services/recurring-sample-data.service';
import { SpendingSettingsAccountExporter } from '../../../src/modules/spending-summary/services/spending-settings-account.exporter';
import { SpendingSampleDataService } from '../../../src/modules/transactions/services/spending-sample-data.service';
import { TransactionsAccountExporter } from '../../../src/modules/transactions/services/transactions-account.exporter';
import { TransactionsAccountPresence } from '../../../src/modules/transactions/services/transactions-account.presence';
import { PositionsSampleDataService } from '../../../src/modules/positions/services/positions-sample-data.service';

export function withoutBusinessPorts(builder: TestingModuleBuilder): TestingModuleBuilder {
    return withoutPresencePorts(withoutGoalsPorts(withoutRecurringPorts(withoutSpendingPorts(withoutPortfolioPorts(builder)))));
}

function withoutPresencePorts(builder: TestingModuleBuilder): TestingModuleBuilder {
    return builder
        .overrideProvider(PositionsAccountPresence)
        .useValue({})
        .overrideProvider(NetWorthAccountPresence)
        .useValue({})
        .overrideProvider(GoalsAccountPresence)
        .useValue({})
        .overrideProvider(PortfolioWatchAccountPresence)
        .useValue({})
        .overrideProvider(BillingSubscriptionAccountPresence)
        .useValue({});
}

function withoutGoalsPorts(builder: TestingModuleBuilder): TestingModuleBuilder {
    return builder.overrideProvider(GoalsSampleDataService).useValue({});
}

function withoutRecurringPorts(builder: TestingModuleBuilder): TestingModuleBuilder {
    return builder.overrideProvider(RecurringAccountExporter).useValue({}).overrideProvider(RecurringSampleDataService).useValue({});
}

function withoutPortfolioPorts(builder: TestingModuleBuilder): TestingModuleBuilder {
    return builder
        .overrideProvider(FixedIncomeSampleApplication)
        .useValue({})
        .overrideProvider(FixedIncomeAccountExporter)
        .useValue({})
        .overrideProvider(AllocationAccountExporter)
        .useValue({})
        .overrideProvider(AllocationTargetSummary)
        .useValue({})
        .overrideProvider(PortfolioOnboardingSummary)
        .useValue({})
        .overrideProvider(PositionsAccountExporter)
        .useValue({})
        .overrideProvider(PositionsSampleDataService)
        .useValue({});
}

function withoutSpendingPorts(builder: TestingModuleBuilder): TestingModuleBuilder {
    return withoutBankPorts(builder)
        .overrideProvider(AiConsentEraser)
        .useValue({})
        .overrideProvider(AiConsentExporter)
        .useValue({})
        .overrideProvider(SpendingCategoriesAccountExporter)
        .useValue({})
        .overrideProvider(TransactionsAccountExporter)
        .useValue({})
        .overrideProvider(TransactionsAccountPresence)
        .useValue({})
        .overrideProvider(SpendingSampleDataService)
        .useValue({})
        .overrideProvider(SpendingSettingsAccountExporter)
        .useValue({});
}

function withoutBankPorts(builder: TestingModuleBuilder): TestingModuleBuilder {
    return builder
        .overrideProvider(BankConnectionsExporter)
        .useValue({})
        .overrideProvider(BankConnectionsAccountPresence)
        .useValue({})
        .overrideProvider(PluggyCredentialsEraser)
        .useValue({})
        .overrideProvider(BanksOnboardingSummary)
        .useValue({});
}

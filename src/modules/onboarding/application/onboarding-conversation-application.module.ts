import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { AssistantChatApplicationModule } from '../../assistant-chat/application/assistant-chat-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { BankConnectionsApplicationModule } from '../../bank-connections/application/bank-connections-application.module';
import { InvestmentImportApplicationModule } from '../../investment-import/application/investment-import-application.module';
import { SpendingSummaryApplicationModule } from '../../spending-summary/application/spending-summary-application.module';
import { StatementImportApplicationModule } from '../../statement-import/application/statement-import-application.module';
import { OnboardingDomainModule } from '../domain/onboarding-domain.module';
import { OnboardingLogService } from '../services/onboarding-log.service';
import { OnboardingSustainService } from '../services/onboarding-sustain.service';
import { SpendingScriptService } from '../services/spending-script.service';
import { OnboardingConversationApplication } from './onboarding-conversation.application';

@Module({
    imports: [
        OnboardingDomainModule,
        AssistantChatApplicationModule,
        IdentityApplicationModule,
        InvestmentImportApplicationModule,
        StatementImportApplicationModule,
        SpendingSummaryApplicationModule,
        BankConnectionsApplicationModule,
        ObservabilityModule,
        DiscoveryModule
    ],
    providers: [OnboardingLogService, SpendingScriptService, OnboardingSustainService, OnboardingConversationApplication],
    exports: [OnboardingConversationApplication]
})
export class OnboardingConversationApplicationModule {}

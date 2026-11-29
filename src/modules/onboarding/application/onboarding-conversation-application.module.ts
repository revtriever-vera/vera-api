import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { AssistantChatApplicationModule } from '../../assistant-chat/application/assistant-chat-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { BankConnectionsApplicationModule } from '../../bank-connections/application/bank-connections-application.module';
import { InvestmentImportApplicationModule } from '../../investment-import/application/investment-import-application.module';
import { SpendingSummaryApplicationModule } from '../../spending-summary/application/spending-summary-application.module';
import { StatementImportApplicationModule } from '../../statement-import/application/statement-import-application.module';
import { PortfolioWatchApplicationModule } from '../../portfolio-watch/application/portfolio-watch-application.module';
import { onboardingConfig } from '../config/onboarding.config';
import { OnboardingDomainModule } from '../domain/onboarding-domain.module';
import { OnboardingEvolutionPreviewService } from '../services/onboarding-evolution-preview.service';
import { OnboardingInsightsService } from '../services/onboarding-insights.service';
import { OnboardingLogService } from '../services/onboarding-log.service';
import { OnboardingSustainService } from '../services/onboarding-sustain.service';
import { SpendingScriptService } from '../services/spending-script.service';
import { OnboardingConversationApplication } from './onboarding-conversation.application';

@Module({
    imports: [
        ConfigModule.forFeature(onboardingConfig),
        OnboardingDomainModule,
        AssistantChatApplicationModule,
        IdentityApplicationModule,
        InvestmentImportApplicationModule,
        StatementImportApplicationModule,
        SpendingSummaryApplicationModule,
        BankConnectionsApplicationModule,
        PortfolioWatchApplicationModule,
        ObservabilityModule,
        DiscoveryModule
    ],
    providers: [
        OnboardingLogService,
        SpendingScriptService,
        OnboardingSustainService,
        OnboardingEvolutionPreviewService,
        OnboardingInsightsService,
        OnboardingConversationApplication
    ],
    exports: [OnboardingConversationApplication]
})
export class OnboardingConversationApplicationModule {}

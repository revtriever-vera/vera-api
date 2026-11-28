import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { ThrottleModule } from '../../../core/throttle/throttle.module';
import { OnboardingDomainModule } from '../domain/onboarding-domain.module';
import { OnboardingAreaRegistry } from '../services/onboarding-area.registry';
import { OnboardingLogService } from '../services/onboarding-log.service';
import { OnboardingPendingFactRegistry } from '../services/onboarding-pending-fact.registry';
import { OnboardingStateViewService } from '../services/onboarding-state-view.service';
import { OnboardingSampleLogService } from '../services/onboarding-sample-log.service';
import { SampleDataRegistry } from '../services/sample-data.registry';
import { OnboardingSampleApplication } from './onboarding-sample.application';
import { OnboardingStateApplication } from './onboarding-state.application';
import { OnboardingSummaryApplication } from './onboarding-summary.application';

@Module({
    imports: [OnboardingDomainModule, IdentityApplicationModule, ObservabilityModule, DiscoveryModule, ThrottleModule, ContextModule],
    providers: [
        OnboardingLogService,
        OnboardingSampleLogService,
        OnboardingAreaRegistry,
        SampleDataRegistry,
        OnboardingPendingFactRegistry,
        OnboardingStateViewService,
        OnboardingStateApplication,
        OnboardingSummaryApplication,
        OnboardingSampleApplication
    ],
    exports: [OnboardingStateApplication, OnboardingSummaryApplication, OnboardingSampleApplication]
})
export class OnboardingApplicationModule {}

import { Injectable } from '@nestjs/common';
import { OnboardingStateDomain } from '../domain/onboarding-state.domain';
import { OnboardingCloseOutcome, OnboardingResolveOutcome, OnboardingState, OnboardingStep } from '../domain/onboarding.types';
import { OnboardingLogService } from '../services/onboarding-log.service';
import { OnboardingStateViewService } from '../services/onboarding-state-view.service';
import { OnboardingStateView } from './onboarding-state.view';

const MILLISECONDS_PER_SECOND: number = 1000;

@Injectable()
export class OnboardingStateApplication {
    public constructor(
        private readonly onboarding: OnboardingStateDomain,
        private readonly log: OnboardingLogService,
        private readonly views: OnboardingStateViewService
    ) {}

    public async current(): Promise<OnboardingStateView> {
        return this.view(await this.onboarding.current());
    }

    public async start(): Promise<OnboardingStateView> {
        const before: OnboardingState = await this.onboarding.current();
        const state: OnboardingState = await this.onboarding.start();
        if (before.startedAt === null) {
            this.log.started();
        }
        return this.view(state);
    }

    public async completeStep(step: string): Promise<OnboardingStateView> {
        const state: OnboardingState = await this.onboarding.complete(step);
        this.log.stepSettled(step as OnboardingStep, 'done');
        return this.view(state);
    }

    public async skipStep(step: string): Promise<OnboardingStateView> {
        const state: OnboardingState = await this.onboarding.skip(step);
        this.log.stepSettled(step as OnboardingStep, 'skipped');
        return this.view(state);
    }

    public async finish(): Promise<OnboardingStateView> {
        return this.close('finished');
    }

    public async dismiss(): Promise<OnboardingStateView> {
        return this.close('dismissed');
    }

    public async resolvePending(key: string): Promise<OnboardingStateView> {
        const resolved: OnboardingResolveOutcome = await this.onboarding.resolvePending(key);
        if (resolved.removed) {
            this.log.pendingResolved(key);
        }
        return this.view(resolved.state);
    }

    private async view(state: OnboardingState): Promise<OnboardingStateView> {
        return this.views.viewOf(state);
    }

    private async close(outcome: OnboardingCloseOutcome): Promise<OnboardingStateView> {
        const before: OnboardingState = await this.onboarding.current();
        const state: OnboardingState = await this.onboarding.close(outcome);
        if (before.completedAt === null && before.dismissedAt === null) {
            this.log.closed(outcome, (Date.now() - state.createdAt.getTime()) / MILLISECONDS_PER_SECOND);
        }
        return this.view(state);
    }
}

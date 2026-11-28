import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { OnboardingState } from '../domain/onboarding.types';
import { factsToMeasure, PendingCounts } from '../domain/script/pending-resolution';
import { ScriptState } from '../domain/script/script.types';
import { OnboardingStateView, storedScriptOf, viewOf } from '../application/onboarding-state.view';
import { PendingFact } from './onboarding-pending-fact.port';
import { OnboardingPendingFactRegistry } from './onboarding-pending-fact.registry';
import { SampleDataRegistry } from './sample-data.registry';

const NO_COUNTS: PendingCounts = new Map<PendingFact, number | null>();

@Injectable()
export class OnboardingStateViewService {
    public constructor(
        private readonly context: AppContext,
        private readonly samples: SampleDataRegistry,
        private readonly facts: OnboardingPendingFactRegistry
    ) {}

    public async viewOf(state: OnboardingState): Promise<OnboardingStateView> {
        return viewOf(state, this.samples.available(), await this.countsFor(state));
    }

    private async countsFor(state: OnboardingState): Promise<PendingCounts> {
        const script: ScriptState | null = storedScriptOf(state);
        const companyId: string | undefined = this.context.getOrNull()?.companyId;
        const facts: ReadonlySet<PendingFact> = factsToMeasure(script?.pending ?? []);
        if (companyId === undefined || facts.size === 0) {
            return NO_COUNTS;
        }
        return this.facts.measure(companyId, facts);
    }
}

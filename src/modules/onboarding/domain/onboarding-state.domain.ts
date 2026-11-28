import { Injectable } from '@nestjs/common';
import { OnboardingStatesRepository } from '../repositories/onboarding-states.repository';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { storedScriptStateSchema } from '../validation/onboarding-conversation.schemas';
import { PendingItem, ScriptState } from './script/script.types';
import { OnboardingAlreadyClosedError, UnknownOnboardingStepError } from './onboarding.errors';
import {
    completionPatchFor,
    doneAtOf,
    isClosed,
    isOnboardingStep,
    OnboardingCloseOutcome,
    OnboardingResolveOutcome,
    OnboardingState,
    OnboardingStateUpdate,
    OnboardingStep,
    skipPatchFor,
    skippedAtOf
} from './onboarding.types';

@Injectable()
export class OnboardingStateDomain {
    public constructor(private readonly states: OnboardingStatesRepository) {}

    public async current(): Promise<OnboardingState> {
        return this.states.current();
    }

    public async start(): Promise<OnboardingState> {
        const state: OnboardingState = await this.openState();
        if (state.startedAt !== null) {
            return state;
        }
        return this.states.stamp(state.id, { startedAt: new Date() });
    }

    public async complete(step: string): Promise<OnboardingState> {
        const resolved: OnboardingStep = this.parseStep(step);
        const state: OnboardingState = await this.openState();
        if (doneAtOf(state, resolved) !== null) {
            return state;
        }
        return this.states.stamp(state.id, completionPatchFor(resolved, new Date()));
    }

    public async skip(step: string): Promise<OnboardingState> {
        const resolved: OnboardingStep = this.parseStep(step);
        const state: OnboardingState = await this.openState();
        if (skippedAtOf(state, resolved) !== null) {
            return state;
        }
        return this.states.stamp(state.id, skipPatchFor(resolved, new Date()));
    }

    public async close(outcome: OnboardingCloseOutcome): Promise<OnboardingState> {
        const state: OnboardingState = await this.current();
        const own: Date | null = outcome === 'finished' ? state.completedAt : state.dismissedAt;
        if (own !== null) {
            return state;
        }
        if (isClosed(state)) {
            throw new OnboardingAlreadyClosedError();
        }
        const patch: OnboardingStateUpdate = outcome === 'finished' ? { completedAt: new Date() } : { dismissedAt: new Date() };
        return this.states.stamp(state.id, patch);
    }

    public async lockForScript(): Promise<OnboardingState> {
        return this.states.lockCurrent();
    }

    public async saveScript(state: OnboardingState, script: ScriptState, finished: boolean): Promise<OnboardingState> {
        const patch: OnboardingStateUpdate = { script: JSON.stringify(script) };
        if (finished && !isClosed(state)) {
            return this.states.stamp(state.id, { ...patch, completedAt: new Date() });
        }
        return this.states.stamp(state.id, patch);
    }

    @UsingTransaction()
    public async resolvePending(key: string): Promise<OnboardingResolveOutcome> {
        const state: OnboardingState = await this.states.lockCurrent();
        const script: ScriptState | null = state.script === null ? null : storedScriptStateSchema.parse(state.script);
        if (!script?.pending.some((item: PendingItem): boolean => item.key === key)) {
            return { state, removed: false };
        }
        const pending: PendingItem[] = script.pending.filter((item: PendingItem): boolean => item.key !== key);
        const saved: OnboardingState = await this.states.stamp(state.id, { script: JSON.stringify({ ...script, pending }) });
        return { state: saved, removed: true };
    }

    public async markSampleLoaded(): Promise<OnboardingState> {
        const state: OnboardingState = await this.current();
        if (state.sampleLoadedAt !== null) {
            return state;
        }
        return this.states.stamp(state.id, { sampleLoadedAt: new Date() });
    }

    public async clearSampleMark(): Promise<OnboardingState> {
        const state: OnboardingState = await this.current();
        if (state.sampleLoadedAt === null) {
            return state;
        }
        return this.states.stamp(state.id, { sampleLoadedAt: null });
    }

    public async dismissIfOpen(): Promise<OnboardingState> {
        const state: OnboardingState = await this.current();
        if (isClosed(state)) {
            return state;
        }
        return this.states.stamp(state.id, { dismissedAt: new Date() });
    }

    private async openState(): Promise<OnboardingState> {
        const state: OnboardingState = await this.current();
        if (isClosed(state)) {
            throw new OnboardingAlreadyClosedError();
        }
        return state;
    }

    private parseStep(step: string): OnboardingStep {
        if (!isOnboardingStep(step)) {
            throw new UnknownOnboardingStepError(step);
        }
        return step;
    }
}

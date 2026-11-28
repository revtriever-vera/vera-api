import {
    doneAtOf,
    ONBOARDING_STEPS,
    OnboardingState,
    OnboardingStatus,
    OnboardingStep,
    onboardingStatusOf,
    skippedAtOf
} from '../domain/onboarding.types';
import { ONBOARDING_SCRIPT } from '../domain/script/onboarding-steps';
import { PendingCounts, ResolvedPendingItem, resolvePending } from '../domain/script/pending-resolution';
import { ScriptState, ScriptStatus, ScriptView } from '../domain/script/script.types';
import { storedScriptStateSchema } from '../validation/onboarding-conversation.schemas';

export interface OnboardingStepView {
    readonly doneAt: string | null;
    readonly skippedAt: string | null;
}

export interface OnboardingScriptView {
    readonly status: ScriptStatus;
    readonly step: string;
    readonly remainingSteps: number;
    readonly pending: readonly ResolvedPendingItem[];
}

export interface OnboardingStateView {
    readonly status: OnboardingStatus;
    readonly startedAt: string | null;
    readonly steps: {
        readonly assets: OnboardingStepView;
        readonly banks: OnboardingStepView;
    };
    readonly completedAt: string | null;
    readonly dismissedAt: string | null;
    readonly sample: {
        readonly active: boolean;
        readonly available: boolean;
    };
    readonly script: OnboardingScriptView | null;
}

function isoOf(value: Date | null): string | null {
    return value ? value.toISOString() : null;
}

export function storedScriptOf(state: OnboardingState): ScriptState | null {
    if (state.script === null) {
        return null;
    }
    return storedScriptStateSchema.parse(state.script);
}

function scriptViewOf(state: OnboardingState, counts: PendingCounts): OnboardingScriptView | null {
    const stored: ScriptState | null = storedScriptOf(state);
    if (stored === null) {
        return null;
    }
    const view: ScriptView = ONBOARDING_SCRIPT.view(stored);
    return {
        status: view.status,
        step: view.step,
        remainingSteps: view.remainingSteps,
        pending: resolvePending(view.pending, counts)
    };
}

function stepViewOf(state: OnboardingState, step: OnboardingStep): OnboardingStepView {
    return { doneAt: isoOf(doneAtOf(state, step)), skippedAt: isoOf(skippedAtOf(state, step)) };
}

export function viewOf(state: OnboardingState, available: boolean, counts: PendingCounts): OnboardingStateView {
    return {
        status: onboardingStatusOf(state),
        startedAt: isoOf(state.startedAt),
        steps: {
            assets: stepViewOf(state, ONBOARDING_STEPS.assets),
            banks: stepViewOf(state, ONBOARDING_STEPS.banks)
        },
        completedAt: isoOf(state.completedAt),
        dismissedAt: isoOf(state.dismissedAt),
        sample: { active: state.sampleLoadedAt !== null, available },
        script: scriptViewOf(state, counts)
    };
}

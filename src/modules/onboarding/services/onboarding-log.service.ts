import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { MetricsService } from '../../../core/observability/metrics.service';
import { OnboardingCloseOutcome, OnboardingStep, OnboardingStepOutcome } from '../domain/onboarding.types';
import { OnboardingArea } from './onboarding-area-summary.port';
import { PendingFact } from './onboarding-pending-fact.port';

const LOG_IDENTIFIER: string = 'onboarding-wizard';
const STEP_METRIC: string = 'vera_onboarding_step_total';
const CLOSED_METRIC: string = 'vera_onboarding_closed_total';
const TIME_TO_CLOSE_METRIC: string = 'vera_onboarding_time_to_close_seconds';
const SCRIPT_ACTION_METRIC: string = 'vera_onboarding_script_action_total';

@Injectable()
export class OnboardingLogService {
    public constructor(
        private readonly logService: LogService,
        private readonly metrics: MetricsService
    ) {}

    public started(): void {
        this.logService.info({ message: 'onboarding started', identifier: LOG_IDENTIFIER });
    }

    public stepSettled(step: OnboardingStep, outcome: OnboardingStepOutcome): void {
        this.logService.info({ message: 'onboarding step settled', identifier: LOG_IDENTIFIER, meta: { step, outcome } });
        this.metrics.count(STEP_METRIC, { step, outcome });
    }

    public closed(outcome: OnboardingCloseOutcome, secondsSinceCreation: number): void {
        const message: string = outcome === 'finished' ? 'onboarding finished' : 'onboarding dismissed';
        this.logService.info({ message, identifier: LOG_IDENTIFIER });
        this.metrics.count(CLOSED_METRIC, { outcome });
        this.metrics.observe(TIME_TO_CLOSE_METRIC, secondsSinceCreation);
    }

    public scriptStarted(): void {
        this.logService.info({ message: 'onboarding conversation started', identifier: LOG_IDENTIFIER });
        this.metrics.count(SCRIPT_ACTION_METRIC, { action: 'START', outcome: 'active' });
    }

    public scriptAction(action: string, from: string, to: string): void {
        this.logService.info({ message: 'onboarding conversation action', identifier: LOG_IDENTIFIER, meta: { action, from, to } });
        this.metrics.count(SCRIPT_ACTION_METRIC, { action, outcome: to });
    }

    public scriptFile(format: string, read: boolean, to: string): void {
        this.logService.info({ message: 'onboarding conversation file', identifier: LOG_IDENTIFIER, meta: { format, read, to } });
        this.metrics.count(SCRIPT_ACTION_METRIC, { action: 'FILE', outcome: to });
    }

    public evolutionPreview(meta: { status: string; operations: number; sent: boolean; card: boolean }): void {
        this.logService.info({ message: 'onboarding evolution previewed', identifier: LOG_IDENTIFIER, meta });
    }

    public evolutionPreviewFailed(error: unknown): void {
        this.logService.warn({ message: 'onboarding evolution preview unavailable', identifier: LOG_IDENTIFIER, error });
    }

    public summaryAreaFailed(area: OnboardingArea, error: unknown): void {
        this.logService.warn({ message: 'onboarding summary area failed', identifier: LOG_IDENTIFIER, meta: { area }, error });
    }

    public pendingFactFailed(fact: PendingFact, error: unknown): void {
        this.logService.warn({ message: 'onboarding pending fact failed', identifier: LOG_IDENTIFIER, meta: { fact }, error });
    }

    public sustainTold(told: string): void {
        this.logService.info({ message: 'onboarding conversation sustain told', identifier: LOG_IDENTIFIER, meta: { told } });
    }

    public sustainFailed(error: unknown): void {
        this.logService.warn({ message: 'onboarding conversation sustain failed', identifier: LOG_IDENTIFIER, error });
    }

    public pendingResolved(key: string): void {
        this.logService.info({ message: 'onboarding pending resolved by hand', identifier: LOG_IDENTIFIER, meta: { key } });
    }
}

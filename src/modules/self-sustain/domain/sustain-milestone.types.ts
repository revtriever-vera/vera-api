import { Selectable } from 'kysely';
import { SustainCoverageMonths } from '../../../core/database/generated/database.types';

export type SustainCoverageMonth = Selectable<SustainCoverageMonths>;

export const SUSTAIN_MILESTONES_BPS: readonly number[] = [1_000, 2_500, 5_000, 7_500, 10_000];
export const SUSTAIN_MILESTONE_NOTICE_TYPE: string = 'self_sustain_milestone';
export const SUSTAIN_MILESTONE_TEMPLATE: string = 'self-sustain-milestone';
export const SUSTAIN_MILESTONE_PRIORITY: number = 7;
export const SUSTAIN_MILESTONE_EXPIRY_DAYS: number = 30;
export const MAX_COVERAGE_MONTHS: number = 120;

export const SUSTAIN_MILESTONE_OUTCOMES = {
    notReady: 'not_ready',
    sample: 'sample',
    unchanged: 'unchanged',
    notified: 'notified'
} as const;

export type SustainMilestoneOutcome = (typeof SUSTAIN_MILESTONE_OUTCOMES)[keyof typeof SUSTAIN_MILESTONE_OUTCOMES];

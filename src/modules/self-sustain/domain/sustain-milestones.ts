import { SUSTAIN_MILESTONE_NOTICE_TYPE, SUSTAIN_MILESTONES_BPS } from './sustain-milestone.types';

export function milestoneReached(coverageBps: number): number | null {
    const reached: readonly number[] = SUSTAIN_MILESTONES_BPS.filter((milestone: number): boolean => coverageBps >= milestone);
    return reached.at(-1) ?? null;
}

/** O marco mais alto alcançado que ainda não foi avisado; nulo quando não há marco novo acima do último avisado. */
export function milestoneToNotify(coverageBps: number, notifiedBps: number | null): number | null {
    const reached: number | null = milestoneReached(coverageBps);
    if (reached === null || (notifiedBps !== null && reached <= notifiedBps)) {
        return null;
    }
    return reached;
}

export function milestoneNoticeKeyOf(milestoneBps: number): string {
    return `vera:${SUSTAIN_MILESTONE_NOTICE_TYPE}:${String(milestoneBps)}`;
}

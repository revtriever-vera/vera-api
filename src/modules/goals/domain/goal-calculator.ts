import { FULL_SHARE_BPS, Goal, GOAL_STATUSES, GoalPlan, GoalProgress, GoalStatus, LinkValue, PLAN_SLACK_BPS } from './goals.types';

const MONTHS_IN_YEAR: number = 12;
const HALF_BPS: bigint = BigInt(FULL_SHARE_BPS / 2);
const BPS: bigint = BigInt(FULL_SHARE_BPS);

export function monthIndexOf(isoDate: string): number {
    const [year, month]: string[] = isoDate.split('-');
    return Number(year) * MONTHS_IN_YEAR + Number(month) - 1;
}

export function firstOfMonth(isoDate: string): string {
    return `${isoDate.slice(0, 7)}-01`;
}

export function monthOf(isoDate: string, deltaMonths: number): string {
    const index: number = monthIndexOf(isoDate) + deltaMonths;
    return `${String(Math.floor(index / MONTHS_IN_YEAR)).padStart(4, '0')}-${String((index % MONTHS_IN_YEAR) + 1).padStart(2, '0')}`;
}

export function monthsRemaining(today: string, targetDate: string): number {
    return Math.max(1, monthIndexOf(targetDate) - monthIndexOf(today));
}

export function planMonthsBetween(startMonth: string, targetDate: string | null): number {
    return targetDate === null ? 1 : Math.max(1, monthIndexOf(targetDate) - monthIndexOf(startMonth));
}

export function shareOfMinor(valueMinor: number, shareBps: number): number {
    return Number((BigInt(valueMinor) * BigInt(shareBps) + HALF_BPS) / BPS);
}

export function balanceOf(manualMinor: number, links: readonly LinkValue[]): number {
    return links.reduce(
        (sum: number, link: LinkValue): number =>
            link.holdingValueMinor === null || link.ignored ? sum : sum + shareOfMinor(link.holdingValueMinor, link.shareBps),
        manualMinor
    );
}

export function planMonthlyOf(targetMinor: number, plan: GoalPlan): number {
    return Math.ceil(Math.max(0, targetMinor - plan.startMinor) / plan.months);
}

export function expectedOf(targetMinor: number, plan: GoalPlan, today: string): number {
    const elapsed: number = Math.min(plan.months, Math.max(0, monthIndexOf(today) - monthIndexOf(plan.startMonth)));
    return plan.startMinor + Math.round(((targetMinor - plan.startMinor) * elapsed) / plan.months);
}

export function statusOf(goal: Goal, balanceMinor: number, expectedMinor: number, planMonthlyMinor: number, today: string): GoalStatus {
    if (balanceMinor >= goal.targetMinor) {
        return GOAL_STATUSES.done;
    }
    if (goal.targetDate === null) {
        return GOAL_STATUSES.noDate;
    }
    if (today > goal.targetDate) {
        return GOAL_STATUSES.overdue;
    }
    const slackTwiceMinor: number = (planMonthlyMinor * PLAN_SLACK_BPS * 2) / FULL_SHARE_BPS;
    return balanceMinor * 2 < expectedMinor * 2 - slackTwiceMinor ? GOAL_STATUSES.behind : GOAL_STATUSES.onTrack;
}

type LinkCounts = Pick<GoalProgress, 'balanceMinor' | 'remainingMinor' | 'monthDeltaMinor' | 'removedHoldings' | 'ignoredHoldings'>;

function linkCountsOf(goal: Goal, links: readonly LinkValue[], today: string): LinkCounts {
    const balanceMinor: number = balanceOf(goal.manualMinor, links);
    return {
        balanceMinor,
        remainingMinor: Math.max(0, goal.targetMinor - balanceMinor),
        monthDeltaMinor: goal.monthStart.month === firstOfMonth(today) ? balanceMinor - goal.monthStart.minor : null,
        removedHoldings: links.filter((link: LinkValue): boolean => link.holdingValueMinor === null).length,
        ignoredHoldings: links.filter((link: LinkValue): boolean => link.ignored).length
    };
}

function undatedProgressOf(goal: Goal, counts: LinkCounts, today: string): GoalProgress {
    return {
        ...counts,
        monthlyMinor: 0,
        monthsRemaining: 0,
        expectedMinor: 0,
        planMonthlyMinor: 0,
        status: statusOf(goal, counts.balanceMinor, 0, 0, today)
    };
}

export function progressOf(goal: Goal, links: readonly LinkValue[], today: string): GoalProgress {
    const counts: LinkCounts = linkCountsOf(goal, links, today);
    if (goal.targetDate === null) {
        return undatedProgressOf(goal, counts, today);
    }
    const remainingMonths: number = monthsRemaining(today, goal.targetDate);
    const expectedMinor: number = expectedOf(goal.targetMinor, goal.plan, today);
    const planMonthlyMinor: number = planMonthlyOf(goal.targetMinor, goal.plan);
    return {
        ...counts,
        monthlyMinor: Math.ceil(counts.remainingMinor / remainingMonths),
        monthsRemaining: remainingMonths,
        expectedMinor,
        planMonthlyMinor,
        status: statusOf(goal, counts.balanceMinor, expectedMinor, planMonthlyMinor, today)
    };
}

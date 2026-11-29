import {
    CategoryFact,
    CLASS_CONCENTRATION_MIN_BPS,
    ClassFact,
    CUT_FACT_STATUSES,
    DEVIATION_WITHIN,
    FgcGroupFact,
    FiredTrigger,
    GOAL_BEHIND_STATUS,
    GoalFact,
    ISSUER_CONCENTRATION_MIN_BPS,
    ISSUER_FACT_KINDS,
    IssuerFact,
    MATURITY_SOON_MAX_DAYS,
    MaturityFact,
    SPENDING_ABOVE_AVERAGE_MIN_BPS,
    StudyFacts
} from './study-situation.types';
import { STUDY_CLASS_KEYS, StudyClassKey } from './study.types';

type TriggerRule = (facts: StudyFacts) => FiredTrigger | null;

const CLASS_KEYS: ReadonlySet<string> = new Set<string>(STUDY_CLASS_KEYS);

export function isStudyClassKey(value: string | null): value is StudyClassKey {
    return value !== null && CLASS_KEYS.has(value);
}

function largestBy<T>(items: readonly T[], score: (item: T) => number): T | null {
    return items.reduce<T | null>((best: T | null, item: T): T | null => (best === null || score(item) > score(best) ? item : best), null);
}

export function fgcOverLimit(facts: StudyFacts): FiredTrigger | null {
    const over: FgcGroupFact[] = (facts.fgcGroups ?? []).filter((group: FgcGroupFact): boolean => group.overMinor > 0);
    const worst: FgcGroupFact | null = largestBy(over, (group: FgcGroupFact): number => group.overMinor);
    return worst === null ? null : { trigger: 'fgc_over_limit', groupName: worst.groupName };
}

export function maturitySoon(facts: StudyFacts): FiredTrigger | null {
    const soon: MaturityFact[] = (facts.maturities ?? [])
        .filter((item: MaturityFact): boolean => item.daysToMaturity >= 0 && item.daysToMaturity <= MATURITY_SOON_MAX_DAYS)
        .sort((left: MaturityFact, right: MaturityFact): number => left.daysToMaturity - right.daysToMaturity);
    const first: MaturityFact | undefined = soon[0];
    if (first === undefined) {
        return null;
    }
    return { trigger: 'maturity_soon', name: first.name, maturityDate: first.maturityDate, classKey: first.classKey };
}

export function classConcentration(facts: StudyFacts): FiredTrigger | null {
    const heavy: ClassFact[] = (facts.portfolio?.classes ?? []).filter(
        (item: ClassFact): boolean => isStudyClassKey(item.systemKey) && item.shareBps >= CLASS_CONCENTRATION_MIN_BPS
    );
    const largest: ClassFact | null = largestBy(heavy, (item: ClassFact): number => item.shareBps);
    if (largest === null || !isStudyClassKey(largest.systemKey)) {
        return null;
    }
    return { trigger: 'class_concentration', classKey: largest.systemKey, shareBps: largest.shareBps };
}

export function issuerConcentration(facts: StudyFacts): FiredTrigger | null {
    const heavy: IssuerFact[] = (facts.issuers ?? []).filter(
        (row: IssuerFact): boolean =>
            row.kind === ISSUER_FACT_KINDS.group && !row.sovereign && row.name !== null && row.shareBps >= ISSUER_CONCENTRATION_MIN_BPS
    );
    const largest: IssuerFact | null = largestBy(heavy, (row: IssuerFact): number => row.shareBps);
    if (largest?.name === undefined || largest.name === null) {
        return null;
    }
    return { trigger: 'issuer_concentration', groupName: largest.name, shareBps: largest.shareBps };
}

export function targetDeviation(facts: StudyFacts): FiredTrigger | null {
    const deviation: { readonly classId: string; readonly status: string } | null = facts.portfolio?.largestDeviation ?? null;
    if (deviation === null || deviation.status === DEVIATION_WITHIN) {
        return null;
    }
    const item: ClassFact | undefined = facts.portfolio?.classes.find((entry: ClassFact): boolean => entry.classId === deviation.classId);
    if (item === undefined) {
        return null;
    }
    return { trigger: 'target_deviation', className: item.displayName, shareBps: item.shareBps, targetBps: item.targetBps };
}

function excessOf(category: CategoryFact): number {
    return category.spentMinor - (category.averageMinor ?? 0);
}

export function spendingAboveAverage(facts: StudyFacts): FiredTrigger | null {
    const above: CategoryFact[] = (facts.spending?.categories ?? []).filter(
        (category: CategoryFact): boolean =>
            category.averageMinor !== null && category.deltaBps !== null && category.deltaBps >= SPENDING_ABOVE_AVERAGE_MIN_BPS
    );
    const largest: CategoryFact | null = largestBy(above, excessOf);
    if (largest === null || facts.spending === null) {
        return null;
    }
    return {
        trigger: 'spending_above_average',
        categoryName: largest.name,
        deltaBps: largest.deltaBps ?? 0,
        averageMonths: facts.spending.averageMonths
    };
}

export function cutSuggested(facts: StudyFacts): FiredTrigger | null {
    const statuses: readonly string[] = CUT_FACT_STATUSES;
    if (facts.cuts === null || !statuses.includes(facts.cuts.status)) {
        return null;
    }
    return { trigger: 'cut_suggested', goalBps: facts.cuts.goalBps };
}

export function goalBehind(facts: StudyFacts): FiredTrigger | null {
    const behind: GoalFact | undefined = (facts.goals ?? []).find((goal: GoalFact): boolean => goal.status === GOAL_BEHIND_STATUS);
    return behind === undefined ? null : { trigger: 'goal_behind', goalName: behind.name };
}

export const TRIGGER_RULES: readonly TriggerRule[] = [
    fgcOverLimit,
    maturitySoon,
    classConcentration,
    issuerConcentration,
    targetDeviation,
    spendingAboveAverage,
    cutSuggested,
    goalBehind
];

export function firedTriggers(facts: StudyFacts): FiredTrigger[] {
    return TRIGGER_RULES.flatMap((rule: TriggerRule): FiredTrigger[] => {
        const fired: FiredTrigger | null = rule(facts);
        return fired === null ? [] : [fired];
    });
}

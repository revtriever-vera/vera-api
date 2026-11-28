import type { PendingFact } from '../../services/onboarding-pending-fact.port';
import { PORTFOLIO_PENDING, PORTFOLIO_STEPS } from './portfolio/portfolio.types';
import { setupPendingKeyOf, setupStepOf, stepPendingLabelOf } from './script-pending';
import { PendingItem } from './script.types';
import { uncategorizedPending } from './spending/spending-turn';
import { SPENDING_PENDING, SPENDING_STEPS, UNCATEGORIZED_PENDING_KEY } from './spending/spending.types';

export interface ResolvedPendingItem {
    readonly key: string;
    readonly label: string;
    readonly automatic: boolean;
}

export type PendingCounts = ReadonlyMap<PendingFact, number | null>;

const TRANSACTION_KEYS: readonly string[] = [
    SPENDING_PENDING.transactions.key,
    SPENDING_PENDING.statement.key,
    SPENDING_PENDING.statementFormat.key,
    ...[
        SPENDING_STEPS.spendPath,
        SPENDING_STEPS.pluggySecret,
        SPENDING_STEPS.pluggyWidget,
        SPENDING_STEPS.pluggyRange,
        SPENDING_STEPS.statementBank,
        SPENDING_STEPS.statement
    ].map(setupPendingKeyOf)
];

const FACT_OF_KEY: ReadonlyMap<string, PendingFact> = new Map<string, PendingFact>([
    [PORTFOLIO_PENDING.target.key, 'targets'],
    [setupPendingKeyOf(PORTFOLIO_STEPS.target), 'targets'],
    [PORTFOLIO_PENDING.manual.key, 'assets'],
    [setupPendingKeyOf(PORTFOLIO_STEPS.sources), 'assets'],
    [UNCATEGORIZED_PENDING_KEY, 'uncategorized'],
    ...TRANSACTION_KEYS.map((key: string): [string, PendingFact] => [key, 'transactions'])
]);

export function pendingFactOf(key: string): PendingFact | undefined {
    return FACT_OF_KEY.get(key);
}

export function factsToMeasure(items: readonly PendingItem[]): ReadonlySet<PendingFact> {
    const facts: Set<PendingFact> = new Set<PendingFact>();
    for (const item of items) {
        const fact: PendingFact | undefined = pendingFactOf(item.key);
        if (fact !== undefined) {
            facts.add(fact);
        }
    }
    return facts;
}

function canonicalLabelOf(item: PendingItem): string {
    const step: string | null = setupStepOf(item.key);
    return (step === null ? undefined : stepPendingLabelOf(step)) ?? item.label;
}

function isSettled(fact: PendingFact, count: number): boolean {
    return fact === 'uncategorized' ? count === 0 : count > 0;
}

function resolveOne(item: PendingItem, counts: PendingCounts): ResolvedPendingItem | null {
    const label: string = canonicalLabelOf(item);
    const fact: PendingFact | undefined = pendingFactOf(item.key);
    if (fact === undefined) {
        return { key: item.key, label, automatic: false };
    }
    const count: number | null = counts.get(fact) ?? null;
    if (count === null) {
        return { key: item.key, label, automatic: true };
    }
    if (isSettled(fact, count)) {
        return null;
    }
    const current: string = fact === 'uncategorized' ? uncategorizedPending(count).label : label;
    return { key: item.key, label: current, automatic: true };
}

export function resolvePending(items: readonly PendingItem[], counts: PendingCounts): ResolvedPendingItem[] {
    return items
        .map((item: PendingItem): ResolvedPendingItem | null => resolveOne(item, counts))
        .filter((item: ResolvedPendingItem | null): item is ResolvedPendingItem => item !== null);
}

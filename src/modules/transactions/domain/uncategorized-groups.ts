import { Direction, RULE_SCOPES, TransactionView, UncategorizedGroupRow, UncategorizedGroupView } from './transactions.types';

function examplesOf(row: UncategorizedGroupRow, views: ReadonlyMap<string, TransactionView>): TransactionView[] {
    return row.exampleIds.flatMap((id: string): TransactionView[] => {
        const view: TransactionView | undefined = views.get(id);
        return view === undefined ? [] : [view];
    });
}

function toGroupView(row: UncategorizedGroupRow, examples: readonly TransactionView[], direction: Direction): UncategorizedGroupView {
    const key: string = row.counterpartyKey ?? row.descriptionKey ?? '';
    return {
        scope: row.counterpartyKey === null ? RULE_SCOPES.description : RULE_SCOPES.counterparty,
        key,
        label: row.counterpartyName ?? examples[0]?.description ?? key,
        direction,
        currency: row.currency,
        count: row.count,
        totalMinor: row.amountMinor,
        examples
    };
}

function largestFirst(a: UncategorizedGroupView, b: UncategorizedGroupView): number {
    return (
        b.count - a.count ||
        Math.abs(b.totalMinor) - Math.abs(a.totalMinor) ||
        a.label.localeCompare(b.label) ||
        a.key.localeCompare(b.key) ||
        a.currency.localeCompare(b.currency)
    );
}

export function exampleIdsOf(rows: readonly UncategorizedGroupRow[]): string[] {
    return rows.flatMap((row: UncategorizedGroupRow): readonly string[] => row.exampleIds);
}

export function buildUncategorizedGroups(
    rows: readonly UncategorizedGroupRow[],
    views: ReadonlyMap<string, TransactionView>,
    direction: Direction
): UncategorizedGroupView[] {
    return rows
        .map((row: UncategorizedGroupRow): UncategorizedGroupView => toGroupView(row, examplesOf(row, views), direction))
        .sort(largestFirst);
}

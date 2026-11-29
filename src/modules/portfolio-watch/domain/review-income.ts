import { INCOME_SOURCES, OPERATION_KIND_NAMES, IncomeResult, ReviewLedgerEntry, ReviewOperation } from './monthly-review.types';
import { incomeByAssetFromLedger, incomeByAssetFromOperations, incomeOf } from './review-flows';

export interface MonthIncome {
    readonly byAsset: ReadonlyMap<string, number>;
    readonly result: IncomeResult;
    readonly excludedCount: number;
}

function totalOf(byAsset: ReadonlyMap<string, number>): number {
    return [...byAsset.values()].reduce((total: number, amount: number): number => total + amount, 0);
}

function isIncome(operation: ReviewOperation): boolean {
    return operation.kind === OPERATION_KIND_NAMES.income;
}

function excludedOperations(operations: readonly ReviewOperation[], baseCurrency: string): number {
    return operations.filter((operation: ReviewOperation): boolean => isIncome(operation) && incomeOf(operation, baseCurrency) === null)
        .length;
}

function excludedLedger(ledger: readonly ReviewLedgerEntry[], baseCurrency: string): number {
    return ledger.filter((entry: ReviewLedgerEntry): boolean => entry.currency !== baseCurrency).length;
}

export function monthIncomeOf(
    operations: readonly ReviewOperation[],
    ledger: readonly ReviewLedgerEntry[],
    baseCurrency: string
): MonthIncome {
    const hasOperations: boolean = operations.some(isIncome);
    const byAsset: Map<string, number> = hasOperations
        ? incomeByAssetFromOperations(operations, baseCurrency)
        : incomeByAssetFromLedger(ledger, baseCurrency);
    const source: IncomeResult['source'] = hasOperations ? INCOME_SOURCES.operations : INCOME_SOURCES.ledger;
    return {
        byAsset,
        result: { amountMinor: totalOf(byAsset), source },
        excludedCount: hasOperations ? excludedOperations(operations, baseCurrency) : excludedLedger(ledger, baseCurrency)
    };
}

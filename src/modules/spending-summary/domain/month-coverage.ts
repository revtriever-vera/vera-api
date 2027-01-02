import { compareCodeUnits } from '../../../shared/utils/compare-code-units';
import { DateUtil } from '../../../shared/utils/date.util';
import type { AccountDateRange, MonthlyLedger } from '../../transactions/services/transaction-reader.service';
import { addMonths } from './month';
import { ConfirmationState, MonthCoverage, StoredConfirmation } from './month-coverage.types';

interface Boundaries {
    readonly since: string;
    readonly first: string;
    readonly last: string;
    readonly early: string;
    readonly late: string;
}

function boundaries(month: string): Boundaries {
    const first: string = month + '-01';
    const last: string = DateUtil.shiftIsoDate(addMonths(month, 1) + '-01', -1);
    return { since: addMonths(month, -2) + '-01', first, last, early: month + '-05', late: DateUtil.shiftIsoDate(last, -4) };
}

function declaredCoverage(periods: readonly AccountDateRange[], days: Boundaries): Map<string, boolean> {
    const through: Map<string, string> = new Map();
    const sorted: AccountDateRange[] = periods.toSorted((a: AccountDateRange, b: AccountDateRange): number =>
        a.fromDate.localeCompare(b.fromDate)
    );
    for (const period of sorted) {
        const next: string = through.get(period.accountId) ?? days.first;
        const after: string = DateUtil.shiftIsoDate(period.toDate, 1);
        through.set(period.accountId, period.fromDate <= next && after > next ? after : next);
    }
    return new Map([...through].map(([id, next]: [string, string]): [string, boolean] => [id, next > days.last]));
}

function observedCoverage(ledger: MonthlyLedger, days: Boundaries): Map<string, boolean> {
    const first: Map<string, string> = new Map();
    const last: Map<string, string> = new Map();
    for (const { date, accountId } of ledger.transactions) {
        if (date >= days.first && date <= days.last) {
            first.set(accountId, first.get(accountId) ?? date);
            last.set(accountId, date);
        }
    }
    const recent: AccountDateRange[] = ledger.activity.filter((span: AccountDateRange): boolean => span.toDate >= days.since);
    return new Map(
        recent.map(({ accountId, fromDate, toDate }: AccountDateRange): [string, boolean] => {
            const surrounds: boolean = fromDate < days.first && toDate > days.last && first.has(accountId);
            const edges: boolean = (first.get(accountId) ?? days.last) <= days.early && (last.get(accountId) ?? days.first) >= days.late;
            return [accountId, surrounds || edges];
        })
    );
}

export function confirmationState(
    row: StoredConfirmation | null,
    latestUndo: Date | null,
    latestUpload: Date | null = null
): ConfirmationState {
    if (row === null) {
        return { confirmed: false, revision: null, awaitingUpload: false };
    }
    if (row.confirmed && latestUndo !== null && latestUndo > row.updatedAt) {
        return { confirmed: false, revision: row.revision, awaitingUpload: latestUpload === null || latestUpload <= latestUndo };
    }
    return { confirmed: row.confirmed, revision: row.revision, awaitingUpload: false };
}

export function monthCoverage(
    month: string,
    ledger: MonthlyLedger,
    periods: readonly AccountDateRange[],
    confirmation: ConfirmationState,
    isPartial: boolean = false
): MonthCoverage {
    const days: Boundaries = boundaries(month);
    const observed: ReadonlyMap<string, boolean> = observedCoverage(ledger, days);
    const declared: ReadonlyMap<string, boolean> = declaredCoverage(periods, days);
    const accounts: string[] = [...new Set([...observed.keys(), ...declared.keys()])].filter((id: string): boolean =>
        ledger.statementAccountIds.has(id)
    );
    const incompleteAccountIds: string[] = accounts.filter((id: string): boolean => !declared.get(id) && !observed.get(id));
    const { confirmed, revision, awaitingUpload }: ConfirmationState = confirmation;
    const complete: boolean = !isPartial && !awaitingUpload && (confirmed || (accounts.length > 0 && incompleteAccountIds.length === 0));
    return { confirmed, revision, complete, incompleteAccountIds: complete ? [] : incompleteAccountIds.toSorted(compareCodeUnits) };
}

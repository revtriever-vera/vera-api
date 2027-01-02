import { describe, expect, it } from 'vitest';
import type { AccountDateRange, LedgerTransaction, MonthlyLedger } from '../../transactions/services/transaction-reader.service';
import { monthCoverage } from './month-coverage';
import type { MonthConfirmation } from './month-coverage.types';

const UNCONFIRMED: MonthConfirmation = { confirmed: false, revision: null };
const MONTH: string = '2026-12';

function range(fromDate: string, toDate: string, accountId: string = 'bank'): AccountDateRange {
    return { accountId, fromDate, toDate };
}

function transaction(date: string, accountId: string): LedgerTransaction {
    return {
        id: date,
        accountId,
        date,
        amountMinor: -100,
        categoryId: null,
        description: 'shop',
        normalizedDescription: 'SHOP',
        counterpartyKey: null,
        importId: null,
        isCard: false,
        numberLast4: null,
        institutionName: null
    };
}

function ledger(...activity: AccountDateRange[]): MonthlyLedger {
    return {
        activity,
        transactions: activity.flatMap((span) => [transaction(span.fromDate, span.accountId), transaction(span.toDate, span.accountId)]),
        bankAccountIds: new Set(['bank', 'other'])
    };
}

describe('month coverage', () => {
    it('uses the declared period even with a single row and never stretches a partial declaration to the dates of transactions', () => {
        const sparse = ledger(range('2026-12-14', '2026-12-14'));
        const full = ledger(range('2026-12-01', '2026-12-31'));
        expect(monthCoverage(MONTH, sparse, [range('2026-11-30', '2026-12-31')], UNCONFIRMED).complete).toBe(true);
        expect(monthCoverage(MONTH, full, [range('2026-12-02', '2026-12-31')], UNCONFIRMED)).toMatchObject({
            complete: false,
            incompleteAccountIds: ['bank']
        });
    });

    it('joins contiguous declarations within the same account only, without bridging gaps', () => {
        const data = ledger(range('2026-12-12', '2026-12-20'));
        const first = range('2026-12-01', '2026-12-15');
        expect(monthCoverage(MONTH, data, [range('2026-12-16', '2026-12-31'), first], UNCONFIRMED).complete).toBe(true);
        expect(monthCoverage(MONTH, data, [first, range('2026-12-17', '2026-12-31')], UNCONFIRMED).complete).toBe(false);
        expect(monthCoverage(MONTH, data, [first, range('2026-12-16', '2026-12-31', 'other')], UNCONFIRMED).complete).toBe(false);
    });

    it('accepts the fifth and the fifth-to-last day including leap years', () => {
        expect(monthCoverage(MONTH, ledger(range('2026-12-05', '2026-12-27')), [], UNCONFIRMED).complete).toBe(true);
        expect(monthCoverage(MONTH, ledger(range('2026-12-06', '2026-12-27')), [], UNCONFIRMED).complete).toBe(false);
        expect(monthCoverage(MONTH, ledger(range('2026-12-05', '2026-12-26')), [], UNCONFIRMED).complete).toBe(false);
        expect(monthCoverage('2024-02', ledger(range('2024-02-05', '2024-02-25')), [], UNCONFIRMED).complete).toBe(true);
        expect(monthCoverage('2024-02', ledger(range('2024-02-05', '2024-02-24')), [], UNCONFIRMED).complete).toBe(false);
    });

    it('accepts transactions straddling the month and reports a gap on another bank account', () => {
        const span = range('2025-10-31', '2027-06-01');
        const other = range('2026-12-15', '2026-12-31', 'other');
        expect(monthCoverage(MONTH, ledger(span), [], UNCONFIRMED).complete).toBe(true);
        expect(monthCoverage(MONTH, ledger(span, other), [], UNCONFIRMED)).toMatchObject({
            complete: false,
            incompleteAccountIds: ['other']
        });
        expect(monthCoverage(MONTH, ledger(span, other), [], { confirmed: true, revision: 'new' })).toMatchObject({
            complete: true,
            incompleteAccountIds: [],
            revision: 'new'
        });
    });

    it('never joins early and late dates of different accounts or uses a credit card cycle for bank coverage', () => {
        const early = range('2026-12-03', '2026-12-10');
        const late = range('2026-12-17', '2026-12-28', 'other');
        const card = range('2026-12-01', '2026-12-31', 'card');
        expect(monthCoverage(MONTH, ledger(early, late, card), [card], UNCONFIRMED).incompleteAccountIds).toEqual(['bank', 'other']);
        expect(monthCoverage(MONTH, ledger(late, early, card), [card], UNCONFIRMED).incompleteAccountIds).toEqual(['bank', 'other']);
        expect(monthCoverage(MONTH, ledger(card), [card], UNCONFIRMED).complete).toBe(false);
        expect(monthCoverage(MONTH, ledger(), [], UNCONFIRMED).complete).toBe(false);
    });
});

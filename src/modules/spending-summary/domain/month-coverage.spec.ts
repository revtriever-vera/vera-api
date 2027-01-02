import { describe, expect, it } from 'vitest';
import type { AccountDateRange, LedgerTransaction, MonthlyLedger } from '../../transactions/services/transaction-reader.service';
import { confirmationState, monthCoverage } from './month-coverage';
import type { ConfirmationState } from './month-coverage.types';

const UNCONFIRMED: ConfirmationState = confirmationState(null, null);
const MONTH: string = '2026-12';
const CONFIRMED = { month: MONTH, confirmed: true, revision: 'new', updatedAt: new Date('2027-01-01T12:00:00Z') };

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
        isCard: accountId === 'card',
        numberLast4: null,
        institutionName: null
    };
}

function ledger(...activity: AccountDateRange[]): MonthlyLedger {
    return {
        activity,
        transactions: activity.flatMap((span) => [transaction(span.fromDate, span.accountId), transaction(span.toDate, span.accountId)]),
        statementAccountIds: new Set(['bank', 'other', 'card'])
    };
}

describe('month coverage', () => {
    it('aceita o período declarado ou os dois extremos observados na mesma conta', () => {
        const sparse = ledger(range('2026-12-14', '2026-12-14'));
        const full = ledger(range('2026-12-01', '2026-12-31'));
        expect(monthCoverage(MONTH, sparse, [range('2026-11-30', '2026-12-31')], UNCONFIRMED).complete).toBe(true);
        expect(monthCoverage(MONTH, full, [range('2026-12-02', '2026-12-31')], UNCONFIRMED)).toMatchObject({
            complete: true,
            incompleteAccountIds: []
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

    it('exige movimento no mês mesmo se há lançamentos antes e depois dele', () => {
        const span = range('2025-10-31', '2027-06-01');
        const other = range('2026-12-15', '2026-12-31', 'other');
        const data = ledger(span, other);
        const withActivity = { ...data, transactions: [...data.transactions, transaction('2026-12-20', 'bank')] };
        expect(monthCoverage(MONTH, ledger(span), [], UNCONFIRMED).complete).toBe(false);
        expect(monthCoverage(MONTH, withActivity, [], UNCONFIRMED)).toMatchObject({
            complete: false,
            incompleteAccountIds: ['other']
        });
        expect(monthCoverage(MONTH, withActivity, [], confirmationState(CONFIRMED, null))).toMatchObject({
            complete: true,
            incompleteAccountIds: [],
            revision: 'new'
        });
    });

    it('exige cobertura separada de cada conta e cartão', () => {
        const early = range('2026-12-03', '2026-12-10');
        const late = range('2026-12-17', '2026-12-28', 'other');
        const card = range('2026-12-01', '2026-12-31', 'card');
        expect(monthCoverage(MONTH, ledger(early, late, card), [card], UNCONFIRMED).incompleteAccountIds).toEqual(['bank', 'other']);
        expect(monthCoverage(MONTH, ledger(late, early, card), [card], UNCONFIRMED).incompleteAccountIds).toEqual(['bank', 'other']);
        expect(monthCoverage(MONTH, ledger(card), [card], UNCONFIRMED).complete).toBe(true);
        const partial = range('2026-12-01', '2026-12-10', 'card');
        expect(monthCoverage(MONTH, ledger(partial), [], UNCONFIRMED).incompleteAccountIds).toEqual(['card']);
        expect(monthCoverage(MONTH, ledger(), [], UNCONFIRMED).complete).toBe(false);
    });

    it('mantém o mês corrente incompleto mesmo com período declarado e confirmação', () => {
        const full = range('2026-12-01', '2026-12-31');
        const confirmed = confirmationState(CONFIRMED, null);
        expect(monthCoverage(MONTH, ledger(full), [full], confirmed, true).complete).toBe(false);
        expect(monthCoverage(MONTH, ledger(full), [full], confirmed, false).complete).toBe(true);
    });

    it('derruba a confirmação se o extrato foi desfeito depois, mesmo com cobertura automática nas contas restantes', () => {
        const full = range('2026-12-01', '2026-12-31');
        const undoneAt = new Date('2027-01-01T12:00:01Z');
        const state = confirmationState(CONFIRMED, undoneAt);
        expect(monthCoverage(MONTH, ledger(full), [full], state)).toEqual({
            confirmed: false,
            revision: CONFIRMED.revision,
            complete: false,
            incompleteAccountIds: []
        });
        const partial = ledger(range('2026-12-10', '2026-12-15'));
        expect(monthCoverage(MONTH, partial, [], state).incompleteAccountIds).toEqual(['bank']);
        const renewed = { ...CONFIRMED, updatedAt: new Date('2027-01-01T12:00:02Z'), revision: 'renewed' };
        expect(monthCoverage(MONTH, partial, [], confirmationState(renewed, undoneAt))).toMatchObject({
            confirmed: true,
            complete: true,
            revision: 'renewed',
            incompleteAccountIds: []
        });
    });

    it('retoma a cobertura automática só com envio posterior ao último desfazer, sem restaurar a confirmação', () => {
        const undoneAt = new Date('2027-01-01T12:00:02Z');
        const full = ledger(range('2026-12-01', '2026-12-31'));
        const half = ledger(range('2026-12-01', '2026-12-15'));
        const before = confirmationState(CONFIRMED, undoneAt, new Date('2027-01-01T12:00:01Z'));
        const same = confirmationState(CONFIRMED, undoneAt, undoneAt);
        const after = confirmationState(CONFIRMED, undoneAt, new Date('2027-01-01T12:00:03Z'));
        expect(monthCoverage(MONTH, full, [], before).complete).toBe(false);
        expect(monthCoverage(MONTH, full, [], same).complete).toBe(false);
        expect(monthCoverage(MONTH, full, [], after)).toMatchObject({ confirmed: false, complete: true, revision: CONFIRMED.revision });
        expect(monthCoverage(MONTH, half, [], after)).toMatchObject({ confirmed: false, complete: false, incompleteAccountIds: ['bank'] });
    });

    it('preserva a cobertura automática se não havia confirmação ao desfazer', () => {
        const full = range('2026-12-01', '2026-12-31');
        const state = confirmationState({ ...CONFIRMED, confirmed: false }, new Date('2027-01-01T12:00:01Z'));
        expect(monthCoverage(MONTH, ledger(full), [], state)).toMatchObject({ confirmed: false, complete: true });
    });

    it('cobra o extrato de quem teve movimento em outubro ou novembro, sem exigir o de uma conta parada desde setembro', () => {
        const full = range('2026-12-01', '2026-12-31');
        const recent = range('2026-09-01', '2026-10-01', 'other');
        const inactive = range('2026-09-01', '2026-09-30', 'other');
        expect(monthCoverage(MONTH, ledger(full, recent), [], UNCONFIRMED).incompleteAccountIds).toEqual(['other']);
        expect(monthCoverage(MONTH, ledger(full, inactive), [], UNCONFIRMED).complete).toBe(true);
    });
});

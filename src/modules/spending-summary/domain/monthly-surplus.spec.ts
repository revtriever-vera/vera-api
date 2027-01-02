import { describe, expect, it } from 'vitest';
import { DECEMBER_STATEMENT } from '../../../../test/support/december-statement';
import { MonthCoverage } from './month-coverage.types';
import { calculateSurplus } from './monthly-surplus';
import { MonthlySurplus, SurplusTransaction } from './monthly-surplus.types';

const COMPLETE: MonthCoverage = { confirmed: false, revision: null, complete: true, incompleteAccountIds: [] };
const DECEMBER: string = '2026-12';
const NOVEMBER: string = '2026-11';

function row(id: string, date: string, amountMinor: number, overrides: Partial<SurplusTransaction> = {}): SurplusTransaction {
    return {
        id,
        date,
        amountMinor,
        description: id,
        normalizedDescription: id.toUpperCase(),
        accountId: 'checking',
        categoryId: null,
        categoryKind: null,
        categoryKey: null,
        counterpartyKey: null,
        importId: null,
        isCard: false,
        numberLast4: null,
        institutionName: null,
        ...overrides
    };
}

function salary(amountMinor: number = 500_000): SurplusTransaction {
    return row('salary', '2026-12-02', amountMinor, { categoryKind: 'income', categoryKey: 'income' });
}

function payment(amountMinor: number = 250_000, date: string = '2026-12-10', id: string = 'payment'): SurplusTransaction {
    return row(id, date, -amountMinor, { categoryKind: 'transfer', categoryKey: 'card_payment', description: 'PAGAMENTO FATURA' });
}

function card(id: string, date: string, amountMinor: number, accountId: string = 'card'): SurplusTransaction {
    return row(id, date, amountMinor, {
        isCard: true,
        accountId,
        numberLast4: accountId === 'card' ? '1234' : '4321',
        importId: 'bill-' + accountId
    });
}

function december(...rows: SurplusTransaction[]): MonthlySurplus {
    return calculateSurplus(DECEMBER, rows, COMPLETE);
}

describe('monthly surplus', () => {
    it('leaves 550 from the December 5 salary of 7800 and the 73 prototype expenses totaling 7250', () => {
        const rows = DECEMBER_STATEMENT.map(({ date, description, category, amountMinor }, index) =>
            row(String(index), date, amountMinor, {
                description,
                normalizedDescription: description.toUpperCase(),
                categoryId: category,
                categoryKind: category === 'renda' ? 'income' : 'expense'
            })
        );
        const result = december(...rows);

        expect(result).toMatchObject({
            status: 'certain',
            incomeMinor: 780_000,
            expensesMinor: 725_000,
            savedMinor: 55_000,
            undetailedCardMinor: 0,
            reasons: []
        });
        expect(result.entries.filter((item) => item.kind === 'expense')).toHaveLength(73);
        expect(result.entries.filter((item) => item.kind === 'income')).toMatchObject([
            { date: '2026-12-05', description: 'Salário', countedMinor: 780_000 }
        ]);
    });

    it('keeps a categorized grocery purchase and an uncategorized Pix of 50 in another account on the same day', () => {
        const purchase = row('market', '2026-12-05', -5_000, { categoryKind: 'expense', categoryKey: 'groceries' });
        const pix = row('pix', '2026-12-05', 5_000, { accountId: 'other' });
        expect(december(salary(45_000), purchase, pix)).toMatchObject({
            incomeMinor: 45_000,
            expensesMinor: 5_000,
            savedMinor: 40_000,
            unverifiedInflowMinor: 5_000,
            status: 'partial',
            reasons: ['unverified_inflows']
        });
    });

    it('keeps a salary and an equal expense in another account even before categorizing the expense', () => {
        const expense = row('rent', '2026-12-02', -250_000, { accountId: 'other' });
        const expected = { incomeMinor: 250_000, expensesMinor: 250_000, savedMinor: 0, status: 'certain' };
        expect(december(salary(250_000), expense)).toMatchObject(expected);
        expect(december(salary(250_000), { ...expense, categoryKind: 'expense' })).toMatchObject(expected);
    });

    it('still pairs a categorized own transfer with its uncategorized counterpart', () => {
        const debit = row('sent', '2026-12-05', -5_000, { categoryKind: 'transfer', categoryKey: 'own_transfer' });
        const credit = row('received', '2026-12-05', 5_000, { accountId: 'other' });
        expect(december(salary(45_000), debit, credit)).toMatchObject({
            incomeMinor: 45_000,
            expensesMinor: 0,
            savedMinor: 45_000,
            unverifiedInflowMinor: 0,
            status: 'certain'
        });
    });

    it('removes both sides of an own transfer across month boundaries, once per pair', () => {
        const rows = [
            salary(),
            row('sent', '2026-11-30', -40_000),
            row('received', '2026-12-01', 40_000, { accountId: 'savings' }),
            row('another', '2026-12-01', 40_000, { accountId: 'savings' }),
            row('invest', '2026-12-17', -70_000, { categoryKind: 'transfer', categoryKey: 'investments' })
        ];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE)).toMatchObject({ expensesMinor: 0, entries: [] });
        expect(december(...rows)).toMatchObject({
            expensesMinor: 0,
            unverifiedInflowMinor: 40_000,
            savedMinor: 500_000,
            status: 'certain'
        });
    });

    it('subtracts the actual refund from its purchase, including across months, without making it income', () => {
        const rows = [
            row('merchant', '2026-11-29', -10_000),
            row('refund', '2026-12-04', 9_950, { normalizedDescription: 'ESTORNO MERCHANT' }),
            salary()
        ];
        const november = calculateSurplus(NOVEMBER, rows, COMPLETE);
        expect(november).toMatchObject({ expensesMinor: 50, savedMinor: null });
        expect(november.entries[1]).toMatchObject({ transactionId: 'refund', countedMinor: 9950, refundOfId: 'merchant' });
        expect(december(...rows)).toMatchObject({ incomeMinor: 500_000, expensesMinor: 0, savedMinor: 500_000, unverifiedInflowMinor: 0 });
    });

    it('nets a categorized partial refund even without a detected pair and preserves negative savings', () => {
        expect(
            december(salary(20_000), row('debit', '2026-12-10', -30_000), row('return', '2026-12-14', 4_500, { categoryKind: 'expense' }))
        ).toMatchObject({ expensesMinor: 25_500, savedMinor: -5500, status: 'certain', unverifiedInflowMinor: 0 });
    });

    it('reports spending with no claim of savings when no income is recognized', () => {
        expect(december(row('rent', '2026-12-02', -81_250), row('pix', '2026-12-04', 1))).toMatchObject({
            status: 'no_income',
            incomeMinor: 0,
            expensesMinor: 81_250,
            savedMinor: null,
            unverifiedInflowMinor: 1,
            reasons: ['unverified_inflows']
        });
        expect(december()).toMatchObject({ status: 'no_income', expensesMinor: 0, savedMinor: null, reasons: [] });
    });

    it('requests review at precisely 10% of inflows and keeps smaller inflows visible', () => {
        const credits = [salary(90_000), row('first', '2026-12-21', 5_000)];
        expect(december(...credits, row('second', '2026-12-22', 5_000))).toMatchObject({
            status: 'partial',
            reasons: ['unverified_inflows'],
            unverifiedInflowMinor: 10_000,
            savedMinor: 90_000
        });
        expect(december(...credits, row('second', '2026-12-22', 4_999))).toMatchObject({
            status: 'certain',
            reasons: [],
            unverifiedInflowMinor: 9_999,
            savedMinor: 90_000
        });
    });

    it('keeps independent reasons when the month, card and income all need review', () => {
        const rows = [salary(), payment(), row('credit', '2026-12-03', 100_000)];
        const result = calculateSurplus(DECEMBER, rows, { ...COMPLETE, complete: false, incompleteAccountIds: ['checking'] });
        expect(result).toMatchObject({
            status: 'partial',
            expensesMinor: 250_000,
            savedMinor: 250_000,
            reasons: ['incomplete_month', 'missing_card_statement', 'unverified_inflows']
        });
    });
});

describe('card statement reconciliation', () => {
    it('replaces a 2500 payment on December 10 with purchases of 1800 in November and 700 in December', () => {
        const bank = [salary(), payment()];
        const both = [...bank, card('nov', '2026-11-15', -180_000), card('dec', '2026-12-03', -70_000)];
        expect(calculateSurplus(NOVEMBER, bank, COMPLETE).expensesMinor).toBe(0);
        expect(december(...bank)).toMatchObject({
            status: 'partial',
            expensesMinor: 250_000,
            savedMinor: 250_000,
            undetailedCardMinor: 250_000,
            reasons: ['missing_card_statement']
        });
        expect(calculateSurplus(NOVEMBER, both, COMPLETE).expensesMinor).toBe(180_000);
        expect(december(...both)).toMatchObject({ status: 'certain', expensesMinor: 70_000, savedMinor: 430_000, undetailedCardMinor: 0 });
    });

    it('uses one bill only once and adds separate partial payments even across months', () => {
        const rows = [
            salary(),
            card('shop', '2026-11-20', -250_000),
            payment(100_000, '2026-11-30', 'part1'),
            payment(150_000, '2026-12-03', 'part2')
        ];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE)).toMatchObject({ expensesMinor: 250_000, undetailedCardMinor: 0, reasons: [] });
        expect(december(...rows)).toMatchObject({ status: 'certain', expensesMinor: 0, savedMinor: 500_000 });
        expect(december(...rows, payment())).toMatchObject({
            status: 'partial',
            undetailedCardMinor: 250_000,
            expensesMinor: 250_000,
            savedMinor: 250_000
        });
    });

    it('reserves an exact December match before treating an unrelated November payment as a partial one', () => {
        const rows = [salary(), card('shop', '2026-11-20', -250_000), payment(50_000, '2026-11-27', 'unrelated'), payment()];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE)).toMatchObject({
            expensesMinor: 300_000,
            undetailedCardMinor: 50_000,
            reasons: ['missing_card_statement']
        });
        expect(december(...rows)).toMatchObject({ expensesMinor: 0, savedMinor: 500_000, status: 'certain' });
    });

    it('matches 1000 plus 1500 to a 2500 bill and keeps an earlier unrelated 500 undetailed', () => {
        const result = december(
            salary(),
            card('shop', '2026-11-20', -250_000),
            payment(50_000, '2026-12-01', 'unrelated'),
            payment(100_000, '2026-12-05', 'part1'),
            payment(150_000, '2026-12-10', 'part2')
        );
        expect(result).toMatchObject({
            status: 'partial',
            expensesMinor: 50_000,
            undetailedCardMinor: 50_000,
            savedMinor: 450_000,
            reasons: ['missing_card_statement']
        });
        expect(result.entries.filter((item) => item.kind === 'card_payment').map((item) => item.countedMinor)).toEqual([-50_000, 0, 0]);
    });

    it('does not reopen a paid bill when a refund posts after payment', () => {
        const rows = [
            salary(),
            card('shop', '2026-12-02', -250_000),
            payment(),
            { ...card('refund', '2026-12-13', 250_000), normalizedDescription: 'ESTORNO SHOP' }
        ];
        expect(december(...rows)).toMatchObject({ expensesMinor: 0, undetailedCardMinor: 0, savedMinor: 500_000, status: 'certain' });
    });

    it('keeps only the excess when 2500 was paid and 1800 was detailed, and flags a short payment too', () => {
        const purchase = card('shop', '2026-11-20', -180_000);
        const excess = december(salary(), payment(), purchase);
        expect(excess).toMatchObject({
            status: 'partial',
            reasons: ['card_total_mismatch'],
            expensesMinor: 70_000,
            savedMinor: 430_000,
            undetailedCardMinor: 70_000
        });
        expect(excess.entries[1]).toMatchObject({
            kind: 'card_payment',
            amountMinor: -250_000,
            countedMinor: -70_000,
            cardIssue: 'card_total_mismatch'
        });
        expect(december(salary(), payment(150_000), purchase)).toMatchObject({
            status: 'partial',
            reasons: ['card_total_mismatch'],
            expensesMinor: 0,
            savedMinor: 500_000,
            undetailedCardMinor: 0
        });
    });

    it('accepts 45 days, excludes 46 and never offsets a payment with a future purchase', () => {
        expect(december(salary(), payment(), card('shop', '2026-10-26', -250_000))).toMatchObject({
            status: 'certain',
            expensesMinor: 0,
            savedMinor: 500_000
        });
        expect(december(salary(), payment(), card('shop', '2026-10-25', -250_000))).toMatchObject({
            status: 'partial',
            expensesMinor: 250_000,
            savedMinor: 250_000
        });
        expect(december(salary(), payment(), card('shop', '2026-12-11', -250_000))).toMatchObject({
            status: 'partial',
            expensesMinor: 500_000,
            savedMinor: 0
        });
    });

    it('respects the identified card even when another card has an exact total', () => {
        const identified = { ...payment(), description: 'PAGAMENTO FATURA FINAL 1234' };
        const wrong = card('wrong', '2026-11-28', -250_000, 'other');
        const right = card('right', '2026-11-28', -95_000);
        expect(december(salary(), identified, wrong)).toMatchObject({ expensesMinor: 250_000, savedMinor: 250_000 });
        expect(december(salary(), identified, wrong, right)).toMatchObject({
            expensesMinor: 155_000,
            savedMinor: 345_000,
            status: 'partial'
        });
        expect(december(salary(), payment(), wrong, right)).toMatchObject({ expensesMinor: 0, savedMinor: 500_000, status: 'certain' });
    });

    it('uses the matching payment credit to identify a card, without treating the credit as income or proof of purchases', () => {
        const credit = { ...card('credit', '2026-12-11', 250_000), categoryKind: 'transfer', categoryKey: 'card_payment' };
        const unrelated = card('other', '2026-11-28', -250_000, 'other');
        expect(december(salary(), payment(), credit, unrelated)).toMatchObject({
            incomeMinor: 500_000,
            unverifiedInflowMinor: 0,
            expensesMinor: 250_000,
            savedMinor: 250_000,
            status: 'partial'
        });
        expect(december(salary(), payment(), credit, card('shop', '2026-12-05', -250_000))).toMatchObject({
            expensesMinor: 250_000,
            savedMinor: 250_000,
            status: 'certain'
        });
    });

    it('prioritizes the named institution and keeps ambiguous differences undetailed', () => {
        const known = { ...card('one', '2026-11-28', -140_000), institutionName: 'Nubank' };
        const other = { ...card('two', '2026-11-28', -190_000, 'other'), institutionName: 'Banco' };
        const named = { ...payment(), normalizedDescription: 'PAGAMENTO FATURA NUBANK' };
        expect(december(salary(), named, known, other)).toMatchObject({
            status: 'partial',
            expensesMinor: 110_000,
            savedMinor: 390_000,
            undetailedCardMinor: 110_000
        });
        expect(december(salary(), payment(), known, other)).toMatchObject({
            status: 'partial',
            expensesMinor: 250_000,
            savedMinor: 250_000,
            undetailedCardMinor: 250_000
        });
    });

    it('adds mismatched partial payments without spending the same purchases twice', () => {
        const rows = [
            salary(),
            card('first', '2026-11-28', -35_000),
            card('second', '2026-12-01', -145_000),
            payment(100_000, '2026-12-05', 'part1'),
            payment(150_000, '2026-12-10', 'part2')
        ];
        const result = december(...rows);
        expect(result).toMatchObject({
            status: 'partial',
            expensesMinor: 215_000,
            savedMinor: 285_000,
            undetailedCardMinor: 70_000,
            reasons: ['card_total_mismatch']
        });
        expect(result.entries.filter((item) => item.kind === 'card_payment').map((item) => item.countedMinor)).toEqual([0, -70_000]);
    });

    it('uses the exact bill instead of combining two imports from the same card', () => {
        const items = [card('first', '2026-11-18', -250_000), { ...card('other', '2026-12-01', -60_000), importId: 'next' }];
        expect(december(salary(), payment(), ...items)).toMatchObject({ expensesMinor: 60_000, savedMinor: 440_000, status: 'certain' });
    });

    it('subtracts a matched refund from the card bill and counts neither side twice', () => {
        const items = [
            card('shop', '2026-12-01', -60_000),
            card('second', '2026-12-03', -40_000),
            { ...card('refund', '2026-12-04', 60_000), normalizedDescription: 'ESTORNO SHOP' }
        ];
        expect(december(salary(), payment(40_000), ...items)).toMatchObject({
            expensesMinor: 40_000,
            savedMinor: 460_000,
            undetailedCardMinor: 0,
            unverifiedInflowMinor: 0,
            status: 'certain'
        });
    });
});

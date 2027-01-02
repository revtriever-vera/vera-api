import { describe, expect, it } from 'vitest';
import { DECEMBER_STATEMENT } from '../../../../test/support/december-statement';
import { card, COMPLETE, december, DECEMBER, NOVEMBER, payment, row, salary } from '../../../../test/support/surplus-transaction';
import { EMPTY_PLAN_VALUE, EffectiveMonthlyPlan } from './monthly-plan.types';
import { calculateSurplus } from './monthly-surplus';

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

describe('créditos, investimentos e estornos', () => {
    it('não elimina um Pix de cliente por causa de uma aplicação de mesmo valor', () => {
        const investment = row('investment', '2026-12-02', -200_000, { categoryKind: 'transfer', categoryKey: 'investments' });
        const pix = row('customer', '2026-12-02', 200_000, { accountId: 'other' });
        expect(december(salary(), investment, pix)).toMatchObject({ expensesMinor: 0, unverifiedInflowMinor: 200_000, status: 'partial' });
    });

    it.each(['ESTORNO DE "LOJA SUL"', 'DEVOLUCAO DA “LOJA SUL”', 'REEMBOLSO LOJA SUL'])(
        'desconta a devolução parcial na compra de novembro mesmo com categoria de renda em %s',
        (normalizedDescription) => {
            const purchase = row('shop', '2026-11-30', -100_000, { normalizedDescription: 'LOJA SUL' });
            const refund = row('refund', '2026-12-03', 30_000, {
                normalizedDescription,
                categoryKind: 'income',
                categoryKey: 'other_income'
            });
            expect(calculateSurplus(NOVEMBER, [purchase, refund], COMPLETE).expensesMinor).toBe(70_000);
            expect(december(purchase, refund)).toMatchObject({ incomeMinor: 0, expensesMinor: 0, status: 'no_income' });
        }
    );

    it('não presume estorno parcial só pela loja', () => {
        const purchase = row('shop', '2026-12-01', -100_000);
        const credit = row('pix', '2026-12-02', 30_000, { normalizedDescription: 'SHOP' });
        expect(december(purchase, credit)).toMatchObject({ expensesMinor: 100_000, unverifiedInflowMinor: 30_000 });
    });

    it('desconta estorno parcial, desconto e cashback no saldo e nos gastos do cartão', () => {
        const rows = [
            card('shop', '2026-12-02', -30_000),
            { ...card('refund', '2026-12-04', 10_000), normalizedDescription: 'ESTORNO SHOP' },
            card('other', '2026-12-05', -10_000),
            card('discount', '2026-12-06', 1_000),
            { ...card('cashback', '2026-12-07', 4_000), categoryKind: 'income', categoryKey: 'other_income' },
            payment(25_000)
        ];
        expect(december(...rows)).toMatchObject({
            expensesMinor: 25_000,
            incomeMinor: 0,
            unverifiedInflowMinor: 0,
            undetailedCardMinor: 0,
            status: 'no_income'
        });
    });

    it('não anuncia sobra com 35 centavos de rendimento e uma entrada a conferir', () => {
        const interest = row('interest', '2026-12-05', 35, {
            normalizedDescription: 'RENDIMENTO',
            categoryKind: 'income',
            categoryKey: 'other_income'
        });
        const pix = row('pix', '2026-12-03', 500_000);
        expect(december(interest, pix, row('rent', '2026-12-20', -300_000))).toMatchObject({
            incomeMinor: 0,
            status: 'no_income',
            savedMinor: null,
            expensesMinor: 300_000,
            unverifiedInflowMinor: 500_000
        });
        expect(december(interest, salary()).incomeMinor).toBe(500_035);
    });
});

describe('identificação da compra estornada', () => {
    const first = row('first', '2026-11-28', -80_000, { normalizedDescription: 'LOJA SUL' });
    const latest = row('latest', '2026-12-02', -45_000, { normalizedDescription: 'LOJA SUL' });
    const refund = row('refund', '2026-12-03', 45_000, { normalizedDescription: 'ESTORNO LOJA SUL' });

    it('escolhe o valor igual antes da compra maior e mais recente', () => {
        const rows = [salary(), latest, first, { ...refund, amountMinor: 80_000 }];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE).expensesMinor).toBe(0);
        expect(december(...rows).expensesMinor).toBe(45_000);
    });

    it('prefere a compra maior mais recente quando não há valor igual', () => {
        const rows = [salary(), first, latest, { ...refund, amountMinor: 30_000 }];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE).expensesMinor).toBe(80_000);
        expect(december(...rows).expensesMinor).toBe(15_000);
    });

    it('soma estornos parciais no mês da compra e não liga o centavo acima do total', () => {
        const second = { ...refund, id: 'second', date: '2026-12-04', amountMinor: 35_000 };
        const extra = { ...refund, id: 'extra', date: '2026-12-05', amountMinor: 1 };
        const rows = [first, salary(), refund, second, extra];
        const november = calculateSurplus(NOVEMBER, rows, COMPLETE);
        expect(november.expensesMinor).toBe(0);
        expect(november.entries.slice(1)).toMatchObject([{ refundOfId: first.id }, { refundOfId: first.id }]);
        expect(december(...rows)).toMatchObject({ expensesMinor: 0, unverifiedInflowMinor: 1 });
    });
});

describe('renda informada e meta em reais', () => {
    const withPlan = (plan: Partial<EffectiveMonthlyPlan>): EffectiveMonthlyPlan => ({
        income: plan.income ?? EMPTY_PLAN_VALUE,
        savingsGoal: plan.savingsGoal ?? EMPTY_PLAN_VALUE
    });

    it('substitui a renda do extrato sem somar, zera countedMinor da renda substituída e fecha a soma com a sobra', () => {
        const rows = [salary(780_000), row('expenses', '2026-12-10', -725_000, { categoryKind: 'expense' })];
        const result = calculateSurplus(
            DECEMBER,
            rows,
            COMPLETE,
            withPlan({ income: { amountMinor: 832_540, effectiveFrom: DECEMBER, revision: 'rev-1' } })
        );

        expect(result).toMatchObject({
            status: 'certain',
            incomeMinor: 832_540,
            expensesMinor: 725_000,
            savedMinor: 107_540,
            income: {
                source: 'declared',
                effectiveMinor: 832_540,
                statementMinor: 780_000,
                declaredMinor: 832_540,
                declaredEffectiveFrom: DECEMBER,
                declaredRevision: 'rev-1'
            },
            savingsGoal: { defined: false, amountMinor: null, effectiveFrom: null, revision: null, gapMinor: null, excessMinor: null }
        });
        expect(result.entries).toHaveLength(2);
        expect(result.entries.find((item) => item.kind === 'income')).toMatchObject({ amountMinor: 780_000, countedMinor: 0 });
        const entriesSum = result.entries.reduce((sum, item) => sum + item.countedMinor, 0);
        expect(entriesSum + (result.income.declaredMinor ?? 0)).toBe(result.savedMinor);
    });

    it('tira no_income com renda informada mesmo com crédito sem categoria, mas mantém partial quando falta extrato ou fatura', () => {
        const uncategorized = [row('rent', '2026-12-10', -725_000), row('credit', '2026-12-05', 700_000)];
        const plan = withPlan({ income: { amountMinor: 746_025, effectiveFrom: DECEMBER, revision: 'rev-1' } });

        expect(calculateSurplus(DECEMBER, uncategorized, COMPLETE, plan)).toMatchObject({
            status: 'certain',
            reasons: [],
            incomeMinor: 746_025,
            savedMinor: 21_025,
            unverifiedInflowMinor: 700_000,
            income: { source: 'declared', statementMinor: 0, declaredMinor: 746_025 }
        });

        const incomplete = { ...COMPLETE, complete: false, incompleteAccountIds: ['a'] };
        expect(calculateSurplus(DECEMBER, [...uncategorized, payment(100_000)], incomplete, plan)).toMatchObject({
            status: 'partial',
            reasons: ['incomplete_month', 'missing_card_statement'],
            savedMinor: -78_975
        });
    });

    it('mostra a meta sem renda, sem sobra e sem falta', () => {
        const rows = [row('rent', '2026-12-10', -725_000)];
        const result = calculateSurplus(
            DECEMBER,
            rows,
            COMPLETE,
            withPlan({ savingsGoal: { amountMinor: 120_000, effectiveFrom: DECEMBER, revision: 'rev-goal' } })
        );

        expect(result).toMatchObject({
            status: 'no_income',
            incomeMinor: 0,
            savedMinor: null,
            income: { source: 'none', effectiveMinor: null, statementMinor: 0, declaredMinor: null },
            savingsGoal: {
                defined: true,
                amountMinor: 120_000,
                effectiveFrom: DECEMBER,
                revision: 'rev-goal',
                gapMinor: null,
                excessMinor: null
            }
        });
    });

    it.each<[string, number, number, number, number]>([
        ['sobra abaixo da meta', 780_000, 55_000, 65_000, 0],
        ['mês no vermelho soma o déficit à meta', 650_000, -75_000, 195_000, 0],
        ['sobra igual à meta zera falta e folga', 845_000, 120_000, 0, 0],
        ['sobra acima da meta devolve folga e falta zero', 900_000, 175_000, 0, 55_000]
    ])('calcula falta e folga no servidor quando %s', (_label, incomeMinor, savedMinor, gapMinor, excessMinor) => {
        const rows = [row('expenses', '2026-12-10', -725_000)];
        const result = calculateSurplus(
            DECEMBER,
            rows,
            COMPLETE,
            withPlan({
                income: { amountMinor: incomeMinor, effectiveFrom: DECEMBER, revision: 'rev-inc' },
                savingsGoal: { amountMinor: 120_000, effectiveFrom: DECEMBER, revision: 'rev-goal' }
            })
        );

        expect(result.savedMinor).toBe(savedMinor);
        expect(result.savingsGoal).toMatchObject({ defined: true, amountMinor: 120_000, gapMinor, excessMinor });
    });
});

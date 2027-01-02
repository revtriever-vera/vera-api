import { describe, expect, it } from 'vitest';
import { card, COMPLETE, payment, row } from '../../../../test/support/surplus-transaction';
import { calculateSurplus } from './monthly-surplus';
import { SurplusTransaction } from './monthly-surplus.types';

function income(month: string): SurplusTransaction {
    return row('salary-' + month, month + '-01', 500_000, { categoryKind: 'income' });
}

function credit(date: string, amount: number): SurplusTransaction {
    return { ...card('credit-' + date, date, amount), normalizedDescription: 'PAGAMENTO RECEBIDO' };
}

function paid(date: string, amount: number): SurplusTransaction[] {
    return [payment(amount, date, 'debit-' + date), credit(date, amount)];
}

function named(date: string, amount: number, bank: string): SurplusTransaction {
    const description = 'PAGAMENTO FATURA ' + bank;
    return { ...payment(amount, date, 'debit-' + date), description, normalizedDescription: description };
}

describe('cortes que explicam mais de um pagamento do cartão', () => {
    const recurring = [
        income('2025-12'),
        income('2026-01'),
        card('curso 1/3', '2025-11-05', -20_000),
        credit('2025-11-10', 190_000),
        card('mercado nov', '2025-11-18', -100_000),
        card('curso 2/3', '2025-12-05', -20_000),
        ...paid('2025-12-10', 120_000),
        card('mercado dez', '2025-12-18', -80_000),
        card('curso 3/3', '2026-01-05', -20_000),
        ...paid('2026-01-10', 100_000),
        card('mercado jan', '2026-01-18', -70_000)
    ];

    it('aceita a prova enquanto a parcela mantém os dois cortes empatados até o fim do histórico', () => {
        expect(calculateSurplus('2025-12', recurring, COMPLETE)).toMatchObject({
            status: 'certain',
            expensesMinor: 100_000,
            undetailedCardMinor: 0
        });
    });

    it.each<[string, number]>([
        ['2025-12', 100_000],
        ['2026-01', 90_000],
        ['2026-02', 50_000],
        ['2026-03', 0]
    ])('usa o fim das parcelas para escolher o corte sem duplicar gasto em %s', (month, expensesMinor) => {
        const rows = [
            ...recurring,
            income('2026-02'),
            ...paid('2026-02-10', 90_000),
            card('mercado fev', '2026-02-18', -50_000),
            income('2026-03'),
            ...paid('2026-03-10', 50_000)
        ];
        expect(calculateSurplus(month, rows, COMPLETE)).toMatchObject({ status: 'certain', expensesMinor, undetailedCardMinor: 0 });
    });

    it('mantém o saldo de dois mínimos quando o segundo equivale às compras novas', () => {
        const rows = [
            income('2026-01'),
            income('2026-02'),
            card('loja', '2026-01-20', -100_000),
            payment(15_000, '2026-02-10', 'first'),
            card('mercado', '2026-02-18', -20_000),
            payment(20_000, '2026-03-10', 'second'),
            income('2026-04'),
            payment(85_000, '2026-04-10', 'balance')
        ];
        expect(calculateSurplus('2026-02', rows, COMPLETE)).toMatchObject({ status: 'certain', expensesMinor: 20_000 });
        expect(calculateSurplus('2026-04', rows, COMPLETE)).toMatchObject({ status: 'certain', expensesMinor: 0 });
    });

    it('usa as duas partes do pagamento mesmo quando só a primeira também fecha um corte', () => {
        const rows = [
            income('2025-12'),
            card('curso', '2025-11-05', -20_000),
            credit('2025-11-10', 190_000),
            card('mercado', '2025-11-18', -100_000),
            ...paid('2025-12-08', 100_000),
            ...paid('2025-12-10', 20_000)
        ];
        expect(calculateSurplus('2025-12', rows, COMPLETE)).toMatchObject({ status: 'certain', expensesMinor: 0, undetailedCardMinor: 0 });
    });

    it('não soma o débito ambíguo entre as duas partes de um pagamento identificado', () => {
        const rows = [
            income('2025-12'),
            { ...card('curso', '2025-11-05', -20_000), institutionName: 'Inter' },
            { ...card('loja', '2025-11-06', -30_000, 'other'), institutionName: 'Nubank' },
            credit('2025-11-10', 190_000),
            card('mercado', '2025-11-18', -100_000),
            named('2025-12-08', 50_000, 'INTER'),
            payment(25_000, '2025-12-09', 'ambiguous'),
            named('2025-12-10', 70_000, 'INTER')
        ];
        expect(calculateSurplus('2025-12', rows, COMPLETE)).toMatchObject({
            reasons: ['ambiguous_card_payment'],
            expensesMinor: 0,
            undetailedCardMinor: 0
        });
    });

    it('mantém o aviso do crédito sem compras mesmo após quitar uma fatura posterior', () => {
        const rows = [
            income('2026-02'),
            credit('2026-02-10', 150_000),
            card('mercado', '2026-03-18', -80_000),
            income('2026-04'),
            ...paid('2026-04-10', 80_000)
        ];
        expect(calculateSurplus('2026-02', rows, COMPLETE)).toMatchObject({
            status: 'partial',
            reasons: ['card_total_mismatch'],
            expensesMinor: 0
        });
        expect(calculateSurplus('2026-04', rows, COMPLETE)).toMatchObject({ status: 'certain', expensesMinor: 0 });
    });

    it('conserva o crédito de estorno no corte inferido para abater a fatura seguinte', () => {
        const rows = [
            income('2026-03'),
            { ...card('estorno', '2026-02-05', 10_000), normalizedDescription: 'ESTORNO LOJA' },
            credit('2026-02-10', 150_000),
            card('mercado', '2026-02-18', -80_000),
            ...paid('2026-03-10', 70_000)
        ];
        expect(calculateSurplus('2026-03', rows, COMPLETE)).toMatchObject({ status: 'certain', expensesMinor: 0 });
    });
});

describe('saldo comum quando o banco começa depois das faturas', () => {
    it.each([false, true])('não cobra de novo a fatura paga em duas partes, com histórico bancário completo = %s', (fullHistory) => {
        const rows = [
            ...(fullHistory
                ? [income('2026-02'), payment(270_000, '2026-03-13', 'parte-1'), payment(70_000, '2026-03-16', 'parte-2')]
                : []),
            income('2026-04'),
            card('antiga', '2026-02-10', -150_000),
            card('fatura', '2026-02-20', -190_000),
            card('aberta', '2026-03-08', -90_000),
            credit('2026-03-13', 270_000),
            credit('2026-03-16', 70_000),
            card('seguinte', '2026-03-25', -30_000),
            card('nova', '2026-04-10', -40_000),
            payment(120_000, '2026-04-15', 'abril'),
            payment(40_000, '2026-05-15', 'maio')
        ];
        expect(calculateSurplus('2026-04', rows, COMPLETE)).toMatchObject({
            expensesMinor: 40_000,
            undetailedCardMinor: 0,
            status: 'certain',
            reasons: []
        });
    });

    const inter = [
        income('2026-03'),
        income('2026-04'),
        income('2026-05'),
        { ...card('janeiro', '2026-01-20', -150_000), institutionName: 'Inter' },
        card('fevereiro', '2026-02-10', -100_000),
        card('março', '2026-03-01', -20_000),
        named('2026-03-05', 100_000, 'INTER'),
        card('mercado', '2026-03-15', -60_000),
        named('2026-04-05', 80_000, 'INTER')
    ];

    it.each([120_000, 150_000])('retira a dívida já paga antes do extrato sem encobrir a fatura de %i em maio', (amount) => {
        const rows = [...inter, named('2026-05-05', amount, 'INTER')];
        expect(calculateSurplus('2026-03', rows, COMPLETE)).toMatchObject({ expensesMinor: 80_000, undetailedCardMinor: 0 });
        expect(calculateSurplus('2026-05', rows, COMPLETE)).toMatchObject({
            status: 'partial',
            expensesMinor: amount,
            undetailedCardMinor: amount,
            reasons: ['missing_card_statement']
        });
    });

    it('preserva o saldo do outro cartão após um pagamento que podia ser de ambos', () => {
        const rows = [
            ...inter,
            { ...card('outra loja', '2026-02-18', -120_000, 'other'), institutionName: 'Nubank' },
            payment(150_000, '2026-03-02', 'ambiguous'),
            named('2026-05-05', 120_000, 'NUBANK')
        ];
        expect(calculateSurplus('2026-03', rows, COMPLETE).reasons).toContain('ambiguous_card_payment');
        expect(calculateSurplus('2026-05', rows, COMPLETE)).toMatchObject({ status: 'certain', expensesMinor: 0, undetailedCardMinor: 0 });
    });

    it('desconta a dívida antiga quando o pagamento anterior só podia ser do outro cartão', () => {
        const rows = [
            ...inter,
            { ...card('outra loja', '2026-02-18', -120_000, 'other'), institutionName: 'Nubank' },
            named('2026-03-02', 120_000, 'NUBANK'),
            named('2026-05-05', 120_000, 'INTER')
        ];
        expect(calculateSurplus('2026-05', rows, COMPLETE)).toMatchObject({ status: 'partial', undetailedCardMinor: 120_000 });
    });
});

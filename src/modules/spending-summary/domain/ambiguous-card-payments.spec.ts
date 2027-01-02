import { describe, expect, it } from 'vitest';
import { card, COMPLETE, december, NOVEMBER, payment, salary } from '../../../../test/support/surplus-transaction';
import { calculateSurplus } from './monthly-surplus';
import { SurplusTransaction } from './monthly-surplus.types';

const A = { ...card('a', '2026-11-03', -100_000), institutionName: 'Nubank' };
const B = { ...card('b', '2026-11-04', -100_000, 'other'), institutionName: 'Inter' };
const AMBIGUOUS = 'ambiguous_card_payment';

function identified(amount: number, last4: string, date = '2026-12-10'): SurplusTransaction {
    return { ...payment(amount, date, date + last4), description: 'FATURA FINAL ' + last4 };
}

describe('pagamento entre cartões conhecidos', () => {
    it('usa o saldo somado uma vez e lança apenas o centavo que o excede', () => {
        const debit = payment(200_001);
        const result = december(salary(), A, B, debit);
        expect(result).toMatchObject({
            status: 'partial',
            reasons: [AMBIGUOUS],
            undetailedCardMinor: 1,
            expensesMinor: 1,
            savedMinor: 499_999
        });
        expect(result.entries[1]).toMatchObject({ transactionId: debit.id, countedMinor: -1, cardIssue: AMBIGUOUS });
    });

    it.each(['1234', '4321'])('preserva o débito identificado pelo final %s quando o anterior podia quitar qualquer cartão', (last4) => {
        const early = payment(100_000, '2026-12-01', 'early');
        const later = identified(100_000, last4);
        const result = december(salary(), A, B, early, later);
        expect(result).toMatchObject({ status: 'partial', reasons: [AMBIGUOUS], expensesMinor: 0, undetailedCardMinor: 0 });
        expect(result.entries.slice(1)).toMatchObject([
            { transactionId: early.id, countedMinor: 0, cardIssue: AMBIGUOUS },
            { transactionId: later.id, countedMinor: 0, cardIssue: null }
        ]);
    });

    it('respeita o débito identificado antes do ambíguo e conserva o limite do conjunto', () => {
        const first = identified(70_000, '1234', '2026-12-01');
        const second = payment(140_000);
        const result = december(salary(), A, B, first, second);
        expect(result.entries.slice(1)).toMatchObject([
            { countedMinor: 0, cardIssue: 'card_total_mismatch' },
            { countedMinor: -10_000, cardIssue: AMBIGUOUS }
        ]);
        expect(result.undetailedCardMinor).toBe(10_000);
    });

    it('não desloca o excesso do segundo pagamento para o mês anterior', () => {
        const rows = [salary(), A, B, payment(150_000, '2026-11-27', 'early'), identified(60_000, '1234')];
        const november = calculateSurplus(NOVEMBER, rows, COMPLETE);
        expect(november).toMatchObject({ expensesMinor: 200_000, undetailedCardMinor: 0, reasons: [AMBIGUOUS, 'card_total_mismatch'] });
        expect(december(...rows)).toMatchObject({ expensesMinor: 10_000, undetailedCardMinor: 10_000, reasons: ['card_total_mismatch'] });
    });

    it('usa o saldo de todos os bancos mas não aceita o total exato de um terceiro como prova', () => {
        const second = { ...B, institutionName: 'Nubank' };
        const third = { ...card('c', '2026-11-05', -225_000, 'third'), institutionName: 'Itaú' };
        const debit = { ...payment(225_000), description: 'PAGAMENTO FATURA NUBANK' };
        expect(december(salary(), A, second, third, debit)).toMatchObject({
            status: 'partial',
            reasons: [AMBIGUOUS],
            undetailedCardMinor: 0
        });
    });

    it('preserva a dívida para o crédito identificado no cartão que chega quatro dias depois', () => {
        const early = payment(100_000, '2026-12-01', 'early');
        const linked = payment(100_000);
        const credit = { ...card('credit', '2026-12-14', 100_000), categoryKind: 'transfer', categoryKey: 'card_payment' };
        expect(december(salary(), A, B, early, linked, credit)).toMatchObject({ undetailedCardMinor: 0, reasons: [AMBIGUOUS] });
    });

    it('cobre a diferença com o saldo de outro banco sem afirmar qual cartão foi pago', () => {
        const second = { ...B, institutionName: 'Nubank' };
        const third = { ...card('third', '2026-11-05', -200_000, 'third'), institutionName: 'Inter' };
        const early = { ...payment(150_000, '2026-12-01', 'early'), description: 'PAGAMENTO FATURA NUBANK' };
        const result = december(salary(), A, second, third, early, identified(100_000, '1234'));
        expect(result).toMatchObject({ status: 'partial', undetailedCardMinor: 0, reasons: [AMBIGUOUS] });
        expect(result.entries.slice(1)).toMatchObject([{ countedMinor: 0 }, { countedMinor: 0 }]);
    });

    it('não usa duas vezes o saldo comum de três cartões', () => {
        const middle = { ...B, institutionName: 'Nubank' };
        const last = { ...card('third', '2026-11-10', -100_000, 'third'), institutionName: 'Inter' };
        const byBank = { ...payment(100_000, '2026-12-01', 'bank'), description: 'PAGAMENTO FATURA NUBANK' };
        const byFinal = identified(100_000, '4321', '2026-12-03');
        const rows = [salary(), A, middle, last, byBank, byFinal, identified(100_000, '1234')];
        expect(december(...rows)).toMatchObject({ status: 'partial', reasons: [AMBIGUOUS], undetailedCardMinor: 0 });
        expect(december(...rows, payment(1, '2026-12-11', 'extra')).undetailedCardMinor).toBe(1);
    });

    it('abate da dívida total na ordem dos pagamentos sem atribuir um cartão ao primeiro', () => {
        const early = payment(90_000, '2026-11-25', 'early');
        const later = { ...B, date: '2026-11-28' };
        const rows = [salary(), A, later, early, identified(100_000, '1234')];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE)).toMatchObject({ undetailedCardMinor: 0, reasons: [AMBIGUOUS] });
        expect(december(...rows)).toMatchObject({ status: 'certain', undetailedCardMinor: 0 });
    });

    it.each<[number, number]>([
        [10_000, 0],
        [70_000, 10_000]
    ])('usa o saldo cronológico dos dois cartões após pagar %i antes de uma nova compra', (paid, excess) => {
        const rows = [
            salary(),
            A,
            B,
            payment(80_000, '2026-11-12', 'early'),
            identified(paid, '4321', '2026-11-16'),
            card('new', '2026-11-20', -100_000, 'other'),
            identified(60_000, '4321', '2026-12-06'),
            identified(100_000, '1234')
        ];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE)).toMatchObject({
            undetailedCardMinor: 0,
            reasons: [AMBIGUOUS, 'card_total_mismatch']
        });
        expect(december(...rows)).toMatchObject({ status: 'partial', undetailedCardMinor: excess, expensesMinor: excess });
    });
});

import { describe, expect, it } from 'vitest';
import {
    chooseContribution,
    detectContribution,
    lastDayOf,
    monthsBetween,
    operationsCandidate,
    operationsWindow,
    spendingTransfersCandidate
} from './contribution-sources';
import { CategoryMonthNet, ContributionCandidate, ContributionOperation, DetectedContribution } from './sustain-projection.types';

function operation(overrides: Partial<ContributionOperation> = {}): ContributionOperation {
    return {
        kind: 'buy',
        grossMinor: 1_000_000,
        feesMinor: 0,
        withheldTaxMinor: null,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: true,
        ...overrides
    };
}

describe('operationsWindow', () => {
    it('os 12 meses fechados antes do mês corrente, do mais antigo ao mais novo', () => {
        const window: readonly string[] = operationsWindow('2026-11');

        expect(window).toHaveLength(12);
        expect(window[0]).toBe('2025-11');
        expect(window[11]).toBe('2026-10');
    });

    it('último dia do mês, com fevereiro bissexto', () => {
        expect(lastDayOf('2028-02')).toBe('2028-02-29');
        expect(lastDayOf('2026-12')).toBe('2026-12-31');
        expect(monthsBetween('2025-12', '2026-02')).toBe(2);
    });
});

describe('operationsCandidate', () => {
    it('compras com taxas menos vendas menos proventos líquidos, ÷ 12, para baixo', () => {
        const operations: ContributionOperation[] = [
            operation({ grossMinor: 2_000_000, feesMinor: 1_000 }),
            operation({ kind: 'sell', grossMinor: 300_000, feesMinor: 500 }),
            operation({ kind: 'income', grossMinor: 100_000, withheldTaxMinor: 15_000 })
        ];

        const result = operationsCandidate(operations, '2020-01', '2026-11');

        expect(result).toEqual({ monthlyMinor: Math.floor((2_001_000 - 299_500 - 85_000) / 12), months: 12, excludedCount: 0 });
    });

    it('com 4 meses de história divide por 4', () => {
        const result = operationsCandidate([operation({ grossMinor: 400_001 })], '2026-07', '2026-11');

        expect(result).toEqual({ monthlyMinor: 100_000, months: 4, excludedCount: 0 });
    });

    it('menos de 3 meses de história, ou nenhuma operação: nulo', () => {
        expect(operationsCandidate([operation()], '2026-09', '2026-11')).toBeNull();
        expect(operationsCandidate([], null, '2026-11')).toBeNull();
    });

    it('outra moeda converte pelo valor em reais da linha; sem ele, fica de fora e é contada', () => {
        const operations: ContributionOperation[] = [
            operation({ currency: 'USD', grossMinor: 10_000, feesMinor: 100, grossBrlMinor: 55_000 }),
            operation({ currency: 'USD', grossMinor: 10_000, grossBrlMinor: null }),
            operation({ kind: 'income', currency: 'USD', grossMinor: 1_000, grossBrlMinor: null })
        ];

        const result = operationsCandidate(operations, '2020-01', '2026-11');

        expect(result).toEqual({ monthlyMinor: Math.floor(55_550 / 12), months: 12, excludedCount: 2 });
    });

    it('desdobramento, bonificação e compra que não mexeu na posição não entram', () => {
        const operations: ContributionOperation[] = [
            operation({ kind: 'split' }),
            operation({ kind: 'bonus' }),
            operation({ appliedToPosition: false })
        ];

        expect(operationsCandidate(operations, '2020-01', '2026-11')).toEqual({ monthlyMinor: 0, months: 12, excludedCount: 0 });
    });

    it('vendas maiores que as compras dão média negativa', () => {
        const result = operationsCandidate([operation({ kind: 'sell', grossMinor: 1_200_000 })], '2020-01', '2026-11');

        expect(result?.monthlyMinor).toBe(-100_000);
    });
});

describe('spendingTransfersCandidate', () => {
    const nets: CategoryMonthNet[] = [
        { month: '2026-08', categoryId: 'inv', netMinor: -200_000 },
        { month: '2026-09', categoryId: 'inv', netMinor: -100_000 },
        { month: '2026-10', categoryId: 'inv', netMinor: 50_000 },
        { month: '2026-10', categoryId: 'food', netMinor: -900_000 },
        { month: '2026-07', categoryId: 'inv', netMinor: -999_999 }
    ];

    it('saídas líquidas para Investimentos nos meses da média, ÷ meses, para baixo', () => {
        const result = spendingTransfersCandidate(nets, 'inv', ['2026-08', '2026-09', '2026-10']);

        expect(result).toEqual({ monthlyMinor: 83_333, months: 3, excludedCount: 0 });
    });

    it('sem a categoria ou sem meses: nulo', () => {
        expect(spendingTransfersCandidate(nets, null, ['2026-10'])).toBeNull();
        expect(spendingTransfersCandidate(nets, 'inv', [])).toBeNull();
    });
});

describe('detectContribution e chooseContribution', () => {
    const operations: ContributionCandidate = { monthlyMinor: 150_000, months: 12, excludedCount: 1 };
    const transfers: ContributionCandidate = { monthlyMinor: 80_000, months: 3, excludedCount: 0 };

    it('operações primeiro, depois as saídas dos gastos, depois nenhum', () => {
        expect(detectContribution(operations, transfers)).toEqual({ ...operations, source: 'operations' });
        expect(detectContribution({ ...operations, monthlyMinor: 0 }, transfers)).toEqual({ ...transfers, source: 'spending_transfers' });
        expect(detectContribution(null, { ...transfers, monthlyMinor: -5 })).toEqual({
            monthlyMinor: 0,
            source: 'none',
            months: null,
            excludedCount: 0
        });
    });

    it('simulado vence o informado, que vence o detectado', () => {
        const detected: DetectedContribution = detectContribution(operations, null);

        expect(chooseContribution(10, 20, detected)).toEqual({ monthlyMinor: 10, source: 'simulated', months: null });
        expect(chooseContribution(null, 0, detected)).toEqual({ monthlyMinor: 0, source: 'informed', months: null });
        expect(chooseContribution(null, null, detected)).toEqual({ monthlyMinor: 150_000, source: 'operations', months: 12 });
    });
});

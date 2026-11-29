import { describe, expect, it } from 'vitest';
import { computeIncome, incomeWindow } from './sustain-income';
import { SustainIncomeMonthInput, SustainIncomeSpendingInput } from './sustain-income.types';

const SPENDING: SustainIncomeSpendingInput = { fixedAverageMinor: 400_000, groceriesAverageMinor: 132_000 };

function months(count: number, amountMinor: number, overrides: Partial<SustainIncomeMonthInput> = {}): SustainIncomeMonthInput[] {
    return incomeWindow('2026-11', '2020-01')
        .slice(-count)
        .map((month: string): SustainIncomeMonthInput => ({
            month,
            amountMinor,
            source: 'operations',
            hasIncome: amountMinor > 0,
            excludedCount: 0,
            ...overrides
        }));
}

describe('incomeWindow', () => {
    it('até 12 meses fechados antes do mês corrente, do mais antigo ao mais recente', () => {
        const window: string[] = incomeWindow('2026-11', '2020-01');

        expect(window).toHaveLength(12);
        expect([window[0], window[11]]).toEqual(['2025-11', '2026-10']);
    });

    it('começa no primeiro mês com operação ou provento, atravessando o ano', () => {
        expect(incomeWindow('2026-02', '2025-11')).toEqual(['2025-11', '2025-12', '2026-01']);
    });

    it('sem história, ou com ela só no mês corrente, não há mês fechado', () => {
        expect([incomeWindow('2026-11', null), incomeWindow('2026-11', '2026-11')]).toEqual([[], []]);
    });
});

describe('computeIncome', () => {
    it('R$ 5.280 em 12 meses, fixos de R$ 4.000 e mercado de R$ 1.320: os números do card', () => {
        const result = computeIncome({ months: months(12, 44_000) }, SPENDING);

        expect(result).toEqual({
            state: 'ready',
            months: 12,
            fromMonth: '2025-11',
            toMonth: '2026-10',
            totalMinor: 528_000,
            monthlyAverageMinor: 44_000,
            fixedCoverageBps: 1100,
            groceriesAverageMinor: 132_000,
            groceriesMonths: 4,
            excludedCount: 0,
            sources: { operations: 12, ledger: 0 }
        });
    });

    it('de 6 a 11 meses: pronto, com a média pelos meses que existem e tudo para baixo', () => {
        const result = computeIncome({ months: months(7, 10_001) }, SPENDING);

        expect(result).toMatchObject({ state: 'ready', months: 7, totalMinor: 70_007, monthlyAverageMinor: 10_001 });
        expect([result.fixedCoverageBps, result.groceriesMonths]).toEqual([250, 0]);
    });

    it('de 1 a 5 meses: só o total, sem média nem porcentagem', () => {
        const result = computeIncome({ months: months(5, 44_000) }, SPENDING);

        expect(result).toMatchObject({
            state: 'short_history',
            months: 5,
            totalMinor: 220_000,
            monthlyAverageMinor: null,
            fixedCoverageBps: null,
            groceriesMonths: null
        });
    });

    it('sem mês fechado de história: no_history, sem total', () => {
        expect(computeIncome({ months: [] }, SPENDING)).toMatchObject({
            state: 'no_history',
            months: 0,
            fromMonth: null,
            totalMinor: null,
            monthlyAverageMinor: null,
            sources: { operations: 0, ledger: 0 }
        });
    });

    it('sem Gastos, sem fixos ou sem Mercado: a parte que depende deles fica nula', () => {
        const off = computeIncome({ months: months(12, 44_000) }, null);
        const empty = computeIncome({ months: months(12, 44_000) }, { fixedAverageMinor: 0, groceriesAverageMinor: 0 });

        expect([off.fixedCoverageBps, off.groceriesMonths, off.monthlyAverageMinor]).toEqual([null, null, 44_000]);
        expect([empty.fixedCoverageBps, empty.groceriesAverageMinor, empty.groceriesMonths]).toEqual([null, null, null]);
    });

    it('conta os meses por fonte, sem contar mês vazio, e soma os proventos que ficaram de fora', () => {
        const history: SustainIncomeMonthInput[] = months(12, 0, { source: 'ledger' }).map(
            (month: SustainIncomeMonthInput, index: number): SustainIncomeMonthInput => {
                if (index < 4) {
                    return { ...month, amountMinor: 10_000, source: 'operations', hasIncome: true, excludedCount: 1 };
                }
                return index < 8 ? { ...month, amountMinor: 5_000, hasIncome: true } : month;
            }
        );

        const result = computeIncome({ months: history }, SPENDING);

        expect(result.sources).toEqual({ operations: 4, ledger: 4 });
        expect([result.months, result.totalMinor, result.excludedCount]).toEqual([12, 60_000, 4]);
    });
});

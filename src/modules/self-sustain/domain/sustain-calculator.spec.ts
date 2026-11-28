import { describe, expect, it } from 'vitest';
import { computeSustain, sustainStateOf } from './sustain-calculator';
import { SUSTAIN_RATE_BPS, SustainInput, SustainPortfolioInput, SustainSpendingInput } from './sustain.types';

function portfolio(overrides: Partial<SustainPortfolioInput> = {}): SustainPortfolioInput {
    return { totalMinor: 37_200_000, asOf: '2026-11-28', empty: false, missingQuotes: 0, hasSample: false, ...overrides };
}

function spending(overrides: Partial<SustainSpendingInput> = {}): SustainSpendingInput {
    return {
        months: ['2026-08', '2026-09', '2026-10'],
        averageMinor: 690_000,
        fixedAverageMinor: 400_000,
        currentMonth: '2026-11',
        latestMonthWithData: '2026-11',
        hasSample: false,
        groceriesAverageMinor: 132_000,
        ...overrides
    };
}

function input(overrides: Partial<SustainInput> = {}): SustainInput {
    return { baseCurrency: 'BRL', portfolio: portfolio(), spending: spending(), rateBps: SUSTAIN_RATE_BPS, income: null, ...overrides };
}

const NO_AVERAGE: Partial<SustainSpendingInput> = { months: [], averageMinor: null, fixedAverageMinor: null };

describe('computeSustain', () => {
    it('carteira de R$ 372.000, gasto médio de R$ 6.900 e fixos de R$ 4.000: os números do card', () => {
        const result = computeSustain(input());

        expect(result).toEqual({
            state: 'ready',
            rateBps: 400,
            currency: 'BRL',
            portfolio: { totalMinor: 37_200_000, asOf: '2026-11-28', missingQuotes: 0, hasSample: false },
            sustainable: { monthlyMinor: 124_000 },
            spending: {
                averageMinor: 690_000,
                fixedAverageMinor: 400_000,
                months: ['2026-08', '2026-09', '2026-10'],
                hasSample: false,
                availableOn: null
            },
            coverage: { totalBps: 1797, fixedBps: 3100 },
            target: { totalMinor: 207_000_000, remainingMinor: 169_800_000 },
            income: null
        });
    });

    it('arredonda a renda e a cobertura para baixo e o alvo para cima', () => {
        const result = computeSustain(
            input({ portfolio: portfolio({ totalMinor: 100_001 }), spending: spending({ averageMinor: 333, fixedAverageMinor: 7 }) })
        );

        expect(result.sustainable).toEqual({ monthlyMinor: 333 });
        expect(result.coverage).toEqual({ totalBps: 10_000, fixedBps: 475_714 });
        expect(result.target).toEqual({ totalMinor: 99_900, remainingMinor: 0 });
    });

    it('cobertura acima de 100% passa de 10000 e o que falta nunca fica negativo', () => {
        const result = computeSustain(input({ portfolio: portfolio({ totalMinor: 500_000_000 }) }));

        expect(result.coverage?.totalBps).toBe(24_154);
        expect(result.target?.remainingMinor).toBe(0);
    });

    it('sem fixos marcados: cobertura dos fixos nula, a do total continua', () => {
        const result = computeSustain(input({ spending: spending({ fixedAverageMinor: 0 }) }));

        expect(result.coverage).toEqual({ totalBps: 1797, fixedBps: null });
    });

    it('moeda base diferente de BRL: nenhum valor, antes de qualquer outro estado', () => {
        const result = computeSustain(input({ baseCurrency: 'USD', spending: null }));

        expect(result).toEqual({
            state: 'unsupported_currency',
            rateBps: 400,
            currency: 'BRL',
            portfolio: null,
            sustainable: null,
            spending: null,
            coverage: null,
            target: null,
            income: null
        });
    });

    it('só Investimentos: renda preenchida, sem gastos, cobertura e alvo', () => {
        const result = computeSustain(input({ spending: null }));

        expect(result).toMatchObject({ state: 'needs_spending_module', sustainable: { monthlyMinor: 124_000 }, spending: null });
        expect([result.coverage, result.target]).toEqual([null, null]);
    });

    it('só Gastos: gasto médio e alvo preenchidos, sem renda, cobertura nem o que falta', () => {
        const result = computeSustain(input({ portfolio: null }));

        expect(result).toMatchObject({
            state: 'needs_portfolio_module',
            portfolio: null,
            sustainable: null,
            spending: { averageMinor: 690_000 },
            coverage: null,
            target: { totalMinor: 207_000_000, remainingMinor: null }
        });
    });

    it('só Gastos sem mês fechado: sem alvo e com a data em que o número aparece', () => {
        const result = computeSustain(input({ portfolio: null, spending: spending(NO_AVERAGE) }));

        expect(result).toMatchObject({ state: 'needs_portfolio_module', target: null, spending: { availableOn: '2026-12-01' } });
    });

    it('carteira vazia: needs_portfolio_data, com o alvo inteiro por cobrir', () => {
        const result = computeSustain(input({ portfolio: portfolio({ empty: true, totalMinor: 0 }) }));

        expect(result).toMatchObject({
            state: 'needs_portfolio_data',
            sustainable: null,
            coverage: null,
            target: { totalMinor: 207_000_000, remainingMinor: 207_000_000 }
        });
    });

    it('nenhuma transação: needs_spending_data, com a renda preenchida', () => {
        const result = computeSustain(input({ spending: spending({ ...NO_AVERAGE, latestMonthWithData: null }) }));

        expect(result).toMatchObject({
            state: 'needs_spending_data',
            sustainable: { monthlyMinor: 124_000 },
            coverage: null,
            target: null
        });
        expect(result.spending?.availableOn).toBeNull();
    });

    it('só o mês corrente: needs_closed_month com o primeiro dia do mês seguinte, também na virada do ano', () => {
        const november = computeSustain(input({ spending: spending(NO_AVERAGE) }));
        const december = computeSustain(
            input({ spending: spending({ ...NO_AVERAGE, currentMonth: '2026-12', latestMonthWithData: '2026-12' }) })
        );

        expect(november).toMatchObject({ state: 'needs_closed_month', coverage: null, spending: { availableOn: '2026-12-01' } });
        expect(december.spending?.availableOn).toBe('2027-01-01');
    });

    it('só meses antigos, fora da janela: pede um extrato recente', () => {
        const result = computeSustain(input({ spending: spending({ ...NO_AVERAGE, latestMonthWithData: '2026-03' }) }));

        expect(result.state).toBe('needs_spending_data');
        expect(result.spending?.availableOn).toBeNull();
    });

    it('meses fechados sem gasto (só entradas): sem número', () => {
        const result = computeSustain(input({ spending: spending({ averageMinor: 0, fixedAverageMinor: 0 }) }));

        expect(result).toMatchObject({ state: 'needs_spending_data', coverage: null, target: null });
    });

    it('informa os ativos sem cotação e os dados de exemplo dos dois lados', () => {
        const result = computeSustain(
            input({ portfolio: portfolio({ missingQuotes: 2, hasSample: true }), spending: spending({ hasSample: true }) })
        );

        expect(result.portfolio).toMatchObject({ missingQuotes: 2, hasSample: true });
        expect(result.spending?.hasSample).toBe(true);
    });

    it('patrimônio negativo não gera renda negativa', () => {
        expect(computeSustain(input({ portfolio: portfolio({ totalMinor: -50_000 }) })).sustainable).toEqual({ monthlyMinor: 0 });
    });
});

describe('sustainStateOf', () => {
    it('segue a prioridade: moeda, módulos, carteira, gastos, mês fechado', () => {
        const empty: SustainPortfolioInput = portfolio({ empty: true });

        expect(sustainStateOf(input({ baseCurrency: 'USD', portfolio: null }))).toBe('unsupported_currency');
        expect(sustainStateOf(input({ spending: null, portfolio: empty }))).toBe('needs_spending_module');
        expect(sustainStateOf(input({ portfolio: null, spending: spending(NO_AVERAGE) }))).toBe('needs_portfolio_module');
        expect(sustainStateOf(input({ portfolio: empty, spending: spending(NO_AVERAGE) }))).toBe('needs_portfolio_data');
    });
});

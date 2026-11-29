import { describe, expect, it } from 'vitest';
import { SustainIncome } from './sustain-income.types';
import { SustainProjection } from './sustain-projection.types';
import { Sustain } from './sustain.types';
import { incomeSentence, mathSentence, projectionSentences, sustainAnswerText, sustainSentencesOf } from './sustain-text';

const NOTICE_PT: string = 'Estimativa em dinheiro de hoje, com 4% ao ano acima da inflação; não é promessa de rendimento nem recomendação.';

const INCOME: SustainIncome = {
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
};

const READY: Sustain = {
    state: 'ready',
    rateBps: 400,
    currency: 'BRL',
    portfolio: { totalMinor: 37_200_000, asOf: '2026-11-28', missingQuotes: 0, hasSample: false },
    sustainable: { monthlyMinor: 124_050 },
    spending: {
        averageMinor: 690_099,
        fixedAverageMinor: 400_000,
        months: ['2026-08', '2026-09', '2026-10'],
        hasSample: false,
        availableOn: null
    },
    coverage: { totalBps: 1797, fixedBps: 3101 },
    target: { totalMinor: 207_000_000, remainingMinor: 169_800_000 },
    income: INCOME
};

const PROJECTION: SustainProjection = {
    state: 'ready',
    months: 341,
    year: 2055,
    annualRateBps: 400,
    horizonYears: 50,
    startMonth: '2026-11',
    contribution: { monthlyMinor: 150_000, source: 'operations', months: 12 },
    detected: { monthlyMinor: 150_000, source: 'operations', months: 12, excludedCount: 0 },
    informedMonthlyMinor: null
};

const UNAVAILABLE: SustainProjection = { ...PROJECTION, state: 'unavailable', months: null, year: null, contribution: null };

function sustainOf(overrides: Partial<Sustain>): Sustain {
    return { ...READY, ...overrides };
}

describe('texto do sustento', () => {
    it('pronto: cobertura, fixos, proventos e projeção com o aviso, com reais e porcentagens para baixo', () => {
        const text: string = sustainAnswerText(sustainSentencesOf(READY, PROJECTION, 'pt-BR'));

        expect(text).toBe(
            [
                'Seus investimentos já sustentam 17% dos seus gastos: R$ 1.240 por mês de R$ 6.900. Dos gastos fixos, já cobrem 31%. Nos últimos 12 meses caíram R$ 5.280 em proventos, o equivalente a 4 meses de mercado. Pela média, os proventos cobrem 11% dos gastos fixos.',
                `No ritmo de R$ 1.500 por mês, seus investimentos cobrem 100% dos gastos em 2055. ${NOTICE_PT}`
            ].join('\n')
        );
    });

    it('as frases ficam separadas: cobertura, proventos e projeção', () => {
        const sentences = sustainSentencesOf(READY, PROJECTION, 'en');

        expect(sentences.coverage).toEqual([
            'Your investments already cover 17% of your spending: R$1,240 a month out of R$6,900.',
            'Of your fixed spending, they already cover 31%.'
        ]);
        expect(sentences.income).toContain('R$5,280');
        expect(sentences.projection.at(-1)).toBe(
            'Estimate in today’s money, at 4% a year above inflation; not a promise of returns nor a recommendation.'
        );
        expect(sentences.pending).toEqual([]);
    });

    it('a conta em uma linha: patrimônio, taxa e meses da média, só no estado pronto, e fora da resposta do copiloto', () => {
        expect(sustainSentencesOf(READY, null, 'pt-BR').math).toBe(
            'A conta: R$ 372.000 × 4% ao ano ÷ 12, comparado com a média dos seus gastos de 3 meses. O detalhe fica no topo da Visão geral.'
        );
        expect(
            mathSentence(sustainOf({ spending: READY.spending === null ? null : { ...READY.spending, months: ['2026-10'] } }), 'en')
        ).toBe(
            'The math: R$372,000 × 4% a year ÷ 12, compared with your average spending over 1 month. The details are at the top of Overview.'
        );
        expect(mathSentence(sustainOf({ state: 'needs_spending_module', spending: null, coverage: null }), 'pt-BR')).toBeNull();
        expect(mathSentence(sustainOf({ state: 'unsupported_currency', portfolio: null }), 'pt-BR')).toBeNull();
        expect(sustainAnswerText(sustainSentencesOf(READY, null, 'pt-BR'))).not.toContain('A conta:');
    });

    it('sem aporte, com aporte informado e além do horizonte: o ritmo certo e o passo', () => {
        const none: readonly string[] = projectionSentences(
            { ...PROJECTION, contribution: { monthlyMinor: 0, source: 'none', months: null } },
            'pt-BR'
        );
        const informed: readonly string[] = projectionSentences(
            { ...PROJECTION, contribution: { monthlyMinor: 200_000, source: 'informed', months: null } },
            'pt-BR'
        );
        const beyond: readonly string[] = projectionSentences(
            { ...PROJECTION, state: 'beyond_horizon', months: null, year: null },
            'pt-BR'
        );

        expect(none[0]).toBe('Sem aportes novos, seus investimentos cobrem 100% dos gastos em 2055.');
        expect(none[1]).toContain('informe quanto você aporta');
        expect(informed[0]).toBe('No ritmo de R$ 2.000 por mês que você informou, seus investimentos cobrem 100% dos gastos em 2055.');
        expect(beyond[0]).toBe('No ritmo de R$ 1.500 por mês, seus investimentos cobrem 100% dos gastos em mais de 50 anos.');
        expect(beyond[1]).toContain('testar outro valor');
        expect(beyond.at(-1)).toBe(NOTICE_PT);
    });

    it('já cobre tudo ou sem projeção: nenhuma frase de projeção nem aviso', () => {
        expect(projectionSentences({ ...PROJECTION, state: 'already', months: 0, year: null }, 'pt-BR')).toEqual([]);
        expect(projectionSentences(UNAVAILABLE, 'pt-BR')).toEqual([]);
    });

    it('proventos: história curta só com o total e o passo, sem história com o passo, sem porcentagem', () => {
        const short: string | null = incomeSentence(
            {
                ...INCOME,
                state: 'short_history',
                months: 3,
                monthlyAverageMinor: null,
                fixedCoverageBps: null,
                groceriesMonths: null,
                sources: { operations: 0, ledger: 3 }
            },
            'pt-BR'
        );
        const none: string | null = incomeSentence({ ...INCOME, state: 'no_history', months: 0, totalMinor: null }, 'pt-BR');

        expect(short).toBe(
            'Nos últimos 3 meses caíram R$ 5.280 em proventos. Ainda é cedo para uma média: ela aparece com 6 meses. Com a Movimentação da B3, eu conto os proventos dos 12 meses.'
        );
        expect(none).toContain('mande a Movimentação da B3');
        expect(`${short ?? ''}${none ?? ''}`).not.toMatch(/\d+%/);
        expect(incomeSentence(null, 'pt-BR')).toBeNull();
    });

    it('só Investimentos: a renda e o convite para ligar os Gastos, sem porcentagem nem projeção', () => {
        const text: string = sustainAnswerText(
            sustainSentencesOf(
                sustainOf({
                    state: 'needs_spending_module',
                    spending: null,
                    coverage: null,
                    target: { totalMinor: 0, remainingMinor: null }
                }),
                UNAVAILABLE,
                'pt-BR'
            )
        );

        expect(
            text.startsWith(
                'Seus investimentos sustentam R$ 1.240 por mês. Se você ligar os Gastos, eu digo quanto disso paga da sua vida.'
            )
        ).toBe(true);
        expect(text).not.toContain('Estimativa');
    });

    it('só Gastos: o alvo e o convite para ligar os Investimentos', () => {
        const text: string = sustainAnswerText(
            sustainSentencesOf(
                sustainOf({ state: 'needs_portfolio_module', portfolio: null, sustainable: null, coverage: null, income: null }),
                UNAVAILABLE,
                'pt-BR'
            )
        );

        expect(text).toBe(
            'Para seus investimentos pagarem seus gastos de R$ 6.900 por mês, o alvo é R$ 2.070.000. Se você ligar os Investimentos, eu digo quanto falta.'
        );
    });

    it('cada estado sem número diz o que falta e o passo, sem porcentagem', () => {
        const states: readonly Sustain[] = [
            sustainOf({ state: 'needs_portfolio_data', coverage: null, sustainable: { monthlyMinor: 0 } }),
            sustainOf({ state: 'needs_spending_data', coverage: null }),
            sustainOf({
                state: 'needs_closed_month',
                coverage: null,
                spending: { ...(READY.spending as NonNullable<Sustain['spending']>), averageMinor: null, availableOn: '2026-12-01' }
            })
        ];
        const texts: string[] = states.map((sustain: Sustain): string =>
            sustainAnswerText(sustainSentencesOf(sustain, UNAVAILABLE, 'pt-BR'))
        );

        expect(texts[0]).toBe(
            'Falta a sua carteira para eu dizer quanto dos seus gastos ela já paga. Adicione seus investimentos na Carteira.'
        );
        expect(texts[1]).toContain('mande o extrato em Gastos');
        expect(texts[2]).toContain('em 1º de dezembro eu digo quanto disso paga da sua vida');
        for (const text of texts) {
            expect(text.replace('12 meses', '').replace(/proventos[^.]*\./g, '')).not.toMatch(/\d+%/);
        }
    });

    it('outra moeda base: só a frase de que a conta é para carteira em reais, sem valor', () => {
        const sustain: Sustain = {
            ...READY,
            state: 'unsupported_currency',
            portfolio: null,
            sustainable: null,
            spending: null,
            coverage: null,
            target: null,
            income: null
        };

        expect(sustainAnswerText(sustainSentencesOf(sustain, UNAVAILABLE, 'pt-BR'))).toBe(
            'A conta do sustento só existe para carteira em reais, por enquanto.'
        );
        expect(sustainAnswerText(sustainSentencesOf(sustain, UNAVAILABLE, 'en'))).toBe(
            'The self-sustain math only exists for a portfolio in reais, for now.'
        );
    });

    it('ativo sem cotação e dados de exemplo: diz que não sabe o valor daquela parte e que a conta usa exemplo', () => {
        const sentences = sustainSentencesOf(
            sustainOf({ portfolio: { totalMinor: 37_200_000, asOf: '2026-11-28', missingQuotes: 2, hasSample: true } }),
            PROJECTION,
            'pt-BR'
        );

        expect(sentences.coverage).toContain('Não sei o valor de 2 ativos sem cotação, e eles ficaram fora da conta.');
        expect(sentences.coverage).toContain('A conta usa dados de exemplo.');
    });
});

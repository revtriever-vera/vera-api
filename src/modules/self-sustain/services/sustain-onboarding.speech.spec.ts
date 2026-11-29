import { describe, expect, it, vi } from 'vitest';
import { SustainIncome } from '../domain/sustain-income.types';
import { sustainSentencesOf } from '../domain/sustain-text';
import { Sustain } from '../domain/sustain.types';
import { SustainLogService } from './sustain-log.service';
import { onboardingSpeechOf, SustainOnboardingSpeech } from './sustain-onboarding.speech';
import { SustainReaderService } from './sustain-reader.service';
import { SustainTextService } from './sustain-text.service';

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
    income: INCOME
};

const HEADLINE: string = 'Seus investimentos já sustentam 17% dos seus gastos: R$ 1.240 por mês de R$ 6.900.';
const MATH: string =
    'A conta: R$ 372.000 × 4% ao ano ÷ 12, comparado com a média dos seus gastos de 3 meses. O detalhe fica no topo da Visão geral.';

function speechOf(sustain: Sustain): ReturnType<typeof onboardingSpeechOf> {
    return onboardingSpeechOf(sustain, sustainSentencesOf(sustain, null, 'pt-BR'));
}

describe('fala do sustento no onboarding', () => {
    it('pronto: cobertura, a conta em uma linha e os proventos em ready, e a linha do resumo', () => {
        expect(speechOf(READY)).toEqual({
            told: 'full',
            paragraphs: [
                `${HEADLINE} Dos gastos fixos, já cobrem 31%.`,
                MATH,
                'Nos últimos 12 meses caíram R$ 5.280 em proventos, o equivalente a 4 meses de mercado. Pela média, os proventos cobrem 11% dos gastos fixos.'
            ],
            summary: HEADLINE
        });
    });

    it('proventos fora de ready não entram na fala', () => {
        const short: Sustain = { ...READY, income: { ...INCOME, state: 'short_history', months: 3, monthlyAverageMinor: null } };

        expect(speechOf(short)?.paragraphs).toEqual([`${HEADLINE} Dos gastos fixos, já cobrem 31%.`, MATH]);
    });

    it('só Investimentos com carteira: a metade; sem valor na carteira, nada', () => {
        const only: Sustain = { ...READY, state: 'needs_spending_module', spending: null, coverage: null, target: null, income: null };

        expect(speechOf(only)).toEqual({
            told: 'partial',
            paragraphs: ['Seus investimentos sustentam R$ 1.240 por mês. Se você ligar os Gastos, eu digo quanto disso paga da sua vida.'],
            summary: null
        });
        expect(speechOf({ ...only, sustainable: null })).toBeNull();
    });

    it('só Gastos com mês fechado: a frase do alvo; sem média, nada', () => {
        const only: Sustain = {
            ...READY,
            state: 'needs_portfolio_module',
            portfolio: null,
            sustainable: null,
            coverage: null,
            income: null
        };

        expect(speechOf(only)?.paragraphs[0]).toContain('o alvo é R$ 2.070.000');
        expect(speechOf({ ...only, target: null })).toBeNull();
    });

    it('sem mês fechado, carteira vazia, sem extrato ou moeda fora de reais: nenhuma frase', () => {
        for (const state of ['needs_closed_month', 'needs_portfolio_data', 'needs_spending_data', 'unsupported_currency'] as const) {
            expect(speechOf({ ...READY, state, coverage: null })).toBeNull();
        }
    });

    it('lê o sustento pelo mesmo leitor do GET /sustain e não pede projeção', async () => {
        const read = vi.fn().mockResolvedValue(READY);
        const sentences = vi.spyOn(SustainTextService.prototype, 'sentences');
        const speech: SustainOnboardingSpeech = new SustainOnboardingSpeech(
            { read } as unknown as SustainReaderService,
            new SustainTextService(),
            { computed: vi.fn() } as unknown as SustainLogService
        );

        await expect(speech.speech('pt-BR')).resolves.toMatchObject({ told: 'full', summary: HEADLINE });
        expect(read).toHaveBeenCalledTimes(1);
        expect(sentences).toHaveBeenCalledWith(READY, null, 'pt-BR');
    });
});

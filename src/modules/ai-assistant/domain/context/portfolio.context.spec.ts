import { describe, expect, it } from 'vitest';
import { makePrototypeSnapshot } from '../../../../../test/support/portfolio-fixtures';
import { ContributionPlannerService, ContributionSuggestion } from '../../../contribution/services/contribution-planner.service';
import type { PortfolioSnapshot } from '../../../portfolio/services/portfolio-snapshot.service';
import { portfolioContextSchema } from '../../validation/ai-payload.schemas';
import { AiClassEntry, AiPortfolioContext } from './ai-context.types';
import { buildPortfolioContext, wholeUnitsOf } from './portfolio.context';

function reaisOf(text: string): number {
    return Number(text.replace(/[^\d]/g, ''));
}

function classOf(payload: AiPortfolioContext, key: string): AiClassEntry | undefined {
    return payload.carteira_pct.find((entry: AiClassEntry): boolean => entry.chave === key);
}

describe('portfolio context with values the portfolio does not know', () => {
    it('does not present a class with no exchange rate as worth zero', () => {
        const payload: AiPortfolioContext = buildPortfolioContext(makePrototypeSnapshot({ usdRate: null }), null, 'pt-BR').payload;

        expect(classOf(payload, 'cripto')).toMatchObject({
            atual: null,
            situacao: null,
            sem_valor: { ativos: 2, motivos: ['sem_cambio'] }
        });
        expect(payload.sem_valor?.motivos).toEqual(['sem_cambio']);
        expect(portfolioContextSchema.safeParse(payload).success).toBe(true);
    });

    it('keeps the known share of a class with one asset without quote and flags the missing one', () => {
        const payload: AiPortfolioContext = buildPortfolioContext(
            makePrototypeSnapshot({ withoutQuotes: ['PETR4'] }),
            null,
            'pt-BR'
        ).payload;

        expect(classOf(payload, 'acoes_br')?.atual).not.toBeNull();
        expect(classOf(payload, 'acoes_br')?.sem_valor).toEqual({ ativos: 1, motivos: ['sem_cotacao'] });
        expect(payload.sem_valor).toEqual({ ativos: 1, motivos: ['sem_cotacao'] });
        expect(portfolioContextSchema.safeParse(payload).success).toBe(true);
    });

    it('carries no unknown value when every asset has quote and rate', () => {
        const payload: AiPortfolioContext = buildPortfolioContext(makePrototypeSnapshot(), null, 'pt-BR').payload;

        expect(payload.sem_valor).toBeUndefined();
        expect(payload.carteira_pct.every((entry: AiClassEntry): boolean => entry.sem_valor === undefined && entry.atual !== null)).toBe(
            true
        );
    });
});

describe('portfolio context with the value of each class', () => {
    it('gives the value of each class and how much it lacks to reach the target', () => {
        const snapshot: PortfolioSnapshot = makePrototypeSnapshot();
        const payload: AiPortfolioContext = buildPortfolioContext(snapshot, null, 'pt-BR').payload;
        const below = snapshot.classes.find((item) => item.gapMinor >= 100);
        const above = snapshot.classes.find((item) => item.gapMinor <= 0);

        expect(below).toBeDefined();
        expect(above).toBeDefined();
        expect(classOf(payload, below?.systemKey ?? '')?.valor).toMatch(/^R\$ /);
        expect(reaisOf(classOf(payload, below?.systemKey ?? '')?.falta_para_meta ?? '')).toBe(Math.round((below?.gapMinor ?? 0) / 100));
        expect(classOf(payload, above?.systemKey ?? '')?.falta_para_meta).toBeUndefined();
        expect(portfolioContextSchema.safeParse(payload).success).toBe(true);
    });

    it('leaves out the gap when some value of the portfolio is unknown', () => {
        const payload: AiPortfolioContext = buildPortfolioContext(
            makePrototypeSnapshot({ withoutQuotes: ['PETR4'] }),
            null,
            'pt-BR'
        ).payload;

        expect(payload.carteira_pct.every((entry: AiClassEntry): boolean => entry.falta_para_meta === undefined)).toBe(true);
    });
});

describe('planned contribution split', () => {
    it('rounds each class to whole reais so the parts add up to the total', () => {
        expect(wholeUnitsOf([33_334, 33_333, 33_333], 100_000)).toEqual([334, 333, 333]);
        expect(wholeUnitsOf([50_050, 49_950], 100_000)).toEqual([501, 499]);
        expect(wholeUnitsOf([66_667, 33_383], 100_050)).toEqual([667, 334]);
        expect(wholeUnitsOf([], 0)).toEqual([]);
    });

    it.each([100_000, 123_456, 99_999, 500_000])(
        'the contribution_suggestion of %i cents adds up exactly to what was asked',
        (amountMinor: number) => {
            const snapshot: PortfolioSnapshot = makePrototypeSnapshot();
            const planned: ContributionSuggestion | null = new ContributionPlannerService().planOrNull(snapshot, amountMinor);
            const payload: AiPortfolioContext = buildPortfolioContext(snapshot, planned, 'pt-BR').payload;
            const parts: number[] = (payload.aporte_planejado?.por_classe ?? []).map((item): number => reaisOf(item.valor));

            expect(parts.length).toBeGreaterThan(1);
            expect(parts.reduce((sum: number, value: number): number => sum + value, 0)).toBe(
                reaisOf(payload.aporte_planejado?.total ?? '')
            );
            expect(reaisOf(payload.aporte_planejado?.total ?? '')).toBe(Math.round(amountMinor / 100));
        }
    );
});

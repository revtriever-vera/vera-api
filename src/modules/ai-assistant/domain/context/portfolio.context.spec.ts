import { describe, expect, it } from 'vitest';
import { makePrototypeSnapshot } from '../../../../../test/support/portfolio-fixtures';
import { portfolioContextSchema } from '../../validation/ai-payload.schemas';
import { AiClassEntry, AiPortfolioContext } from './ai-context.types';
import { buildPortfolioContext } from './portfolio.context';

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

import { describe, expect, it } from 'vitest';
import type { MonthlyReview } from '../validation/monthly-review.schemas';
import { reviewMatches, reviewPostOf, reviewPostsPage } from './learn-feed-reviews';
import { ReviewPostItem } from './learn-feed-reviews.types';

function review(overrides: Partial<MonthlyReview> = {}): MonthlyReview {
    return {
        month: '2026-11',
        baseCurrency: 'BRL',
        returnPct: 1.5,
        byClass: [],
        benchmarks: {
            cdi: { state: 'ok', returnPct: 1, referenceMonth: '2026-11' },
            ipca: { state: 'no_data', returnPct: null, referenceMonth: null },
            ibovespa: { state: 'no_data', returnPct: null, referenceMonth: null }
        },
        topGainers: [{ assetId: '0199a000-0000-7000-8000-000000000001', symbol: 'PETR4', variationPct: 4.2 }],
        topLosers: [{ assetId: '0199a000-0000-7000-8000-000000000002', symbol: 'VALE3', variationPct: -6.1 }],
        income: { amountMinor: 12_345, source: 'ledger' },
        ...overrides
    } as MonthlyReview;
}

function post(id: string, month: string, date: string): ReviewPostItem {
    return { id, month, date, baseCurrency: 'BRL', returnPct: null, topMover: null, incomeMinor: 0 };
}

describe('learn feed reviews', () => {
    it('makes the post with the return, the largest absolute move and the income, dated when the review was produced', () => {
        expect(reviewPostOf({ id: 'r1', createdAt: new Date('2026-12-01T08:00:00Z'), review: review() })).toEqual({
            id: 'r1',
            month: '2026-11',
            date: '2026-12-01T08:00:00.000Z',
            baseCurrency: 'BRL',
            returnPct: 1.5,
            topMover: { symbol: 'VALE3', variationPct: -6.1 },
            incomeMinor: 12_345
        });
    });

    it('has no return and no mover when the review has none', () => {
        const item = reviewPostOf({
            id: 'r1',
            createdAt: new Date('2026-12-01T08:00:00Z'),
            review: review({ returnPct: undefined, topGainers: [], topLosers: [] })
        });

        expect(item).toMatchObject({ returnPct: null, topMover: null });
    });

    it('is found by raio-x, resumo do mês and the month name in the account language', () => {
        const november: ReviewPostItem = post('r1', '2026-11', '2026-12-01T08:00:00.000Z');

        expect(reviewMatches(november, 'Raio-X', 'pt-BR')).toBe(true);
        expect(reviewMatches(november, 'resumo do mês', 'pt-BR')).toBe(true);
        expect(reviewMatches(november, 'Novembro', 'pt-BR')).toBe(true);
        expect(reviewMatches(november, 'november', 'en')).toBe(true);
        expect(reviewMatches(november, 'outubro', 'pt-BR')).toBe(false);
        expect(reviewMatches(november, 'petr', 'pt-BR')).toBe(false);
    });

    it('pages newest first, after the cursor, with the search and the limit', () => {
        const posts: ReviewPostItem[] = [
            post('r1', '2026-10', '2026-11-01T08:00:00.000Z'),
            post('r3', '2026-12', '2027-01-01T08:00:00.000Z'),
            post('r2', '2026-11', '2026-12-01T08:00:00.000Z')
        ];

        expect(reviewPostsPage(posts, { before: null, search: null, limit: 2 }, 'pt-BR').map((item) => item.id)).toEqual(['r3', 'r2']);
        expect(
            reviewPostsPage(posts, { before: { date: '2026-12-01T08:00:00.000Z', id: 'r2' }, search: null, limit: 5 }, 'pt-BR').map(
                (item) => item.id
            )
        ).toEqual(['r1']);
        expect(reviewPostsPage(posts, { before: null, search: 'outubro', limit: 5 }, 'pt-BR').map((item) => item.id)).toEqual(['r1']);
    });
});

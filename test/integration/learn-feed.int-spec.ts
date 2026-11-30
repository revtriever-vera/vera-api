import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset } from './support/portfolio-seed';

interface FeedItem {
    readonly type: 'document' | 'study' | 'review';
    readonly month?: string;
    readonly returnPct?: number | null;
    readonly topMover?: { readonly symbol: string; readonly variationPct: number } | null;
    readonly incomeMinor?: number;
    readonly id: string;
    readonly symbol?: string;
    readonly assetName?: string;
    readonly logoUrl?: string | null;
    readonly weightLine?: string | null;
    readonly date?: string;
    readonly summary?: string;
    readonly summaryAvailable?: boolean;
    readonly imageUrl?: string | null;
    readonly suggestion?: { readonly reason: string } | null;
}

interface FeedBody {
    readonly notice: string;
    readonly items: readonly FeedItem[];
    readonly nextCursor: string | null;
}

interface ProblemBody {
    readonly type: string;
    readonly requestId: string;
}

const NOW: Date = new Date();
const LOGO: string = 'https://icons.brapi.dev/icons/LRNA3.svg';

function hoursAgo(hours: number): Date {
    return new Date(NOW.getTime() - hours * 3_600_000);
}

describe('GET /learn/feed', () => {
    let harness: AllocationHarness;
    let stocks: string;
    let fund: string;
    let outsider: string;
    let docs: Record<string, string>;

    beforeAll(async () => {
        harness = await AllocationHarness.start('learn_feed');
        stocks = await seedAsset(harness, seed('LRNA3', 'acoes_br', 'acoes_br'), false);
        fund = await seedAsset(harness, seed('LRNB11', 'fii', 'fii'), false);
        outsider = await seedAsset(harness, seed('LRNZ3', 'acoes_br', 'acoes_br'), false);
        await harness.pg.query(`UPDATE "Assets" SET "logoUrl" = $1 WHERE id = $2`, [LOGO, stocks]);
    });

    afterAll(async () => {
        await harness.stop();
    });

    beforeEach(async () => {
        await harness.pg.query('DELETE FROM "MarketDocumentSummaries"');
        await harness.pg.query('DELETE FROM "MarketDocuments"');
        docs = {};
    });

    function seed(symbol: string, classKey: string, typeGroup: string) {
        return { symbol, classKey, market: 'B3', typeGroup, currency: 'BRL', quantity: '1', price: '10', provider: 'brapi' };
    }

    async function document(name: string, assetIds: string[], publishedAt: Date, summary: string | null = null): Promise<void> {
        const id: string = crypto.randomUUID();
        docs[name] = id;
        await harness.pg.query(
            `INSERT INTO "MarketDocuments" (id, source, "externalId", category, title, "publishedAt", url, status, "assetIds")
             VALUES ($1, 'cvm_ipe', $2, 'relevant_fact', $3, $4, $5, 'summarized', $6::uuid[])`,
            [id, `ext-${name}`, `Título ${name}`, publishedAt, `https://example.com/${name}`, assetIds]
        );
        if (summary !== null) {
            await harness.pg.query(
                `INSERT INTO "MarketDocumentSummaries" (id, "documentId", locale, "promptVersion", summary, kind, relevance, discard)
                 VALUES ($1, $2, 'pt-BR', 'v1', $3, 'relevant_fact', 2, false)`,
                [crypto.randomUUID(), id, summary]
            );
        }
    }

    async function monthlyReview(account: Account, month: string, createdAt: Date, returnPct: number | null): Promise<string> {
        const id: string = crypto.randomUUID();
        const payload = {
            month,
            baseCurrency: 'BRL',
            ...(returnPct === null ? {} : { returnPct }),
            byClass: [],
            benchmarks: {
                cdi: { state: 'no_data', returnPct: null, referenceMonth: null },
                ipca: { state: 'no_data', returnPct: null, referenceMonth: null },
                ibovespa: { state: 'no_data', returnPct: null, referenceMonth: null }
            },
            topGainers: [{ assetId: stocks, symbol: 'LRNA3', variationPct: 2.5 }],
            topLosers: [{ assetId: fund, symbol: 'LRNB11', variationPct: -4 }],
            income: { amountMinor: 1234, source: 'ledger' },
            concentration: { topIssuers: [], sectors: [], fgcExposure: { overLimitMinor: 0, groups: [] } },
            coverage: { reason: returnPct === null ? 'no_operations' : null, message: null, generatedAt: createdAt.toISOString() }
        };
        await harness.pg.query(
            `INSERT INTO "MonthlyReviews" (id, "companyId", month, payload, "createdAt") VALUES ($1, $2, $3, $4::jsonb, $5)`,
            [id, account.company.id, month, JSON.stringify(payload), createdAt]
        );
        return id;
    }

    async function hold(account: Account, assetId: string, quantity: string, holderUserId?: string | null): Promise<void> {
        const response = await harness.call(account.token, 'POST', '/positions', { assetId, quantity, holderUserId });
        expect(response.status).toBe(201);
    }

    async function feed(account: Account, query: string = ''): Promise<{ status: number; body: FeedBody }> {
        return harness.call<FeedBody>(account.token, 'GET', `/learn/feed${query}`);
    }

    function documentIds(body: FeedBody): string[] {
        return body.items.filter((item: FeedItem): boolean => item.type === 'document').map((item: FeedItem): string => item.id);
    }

    async function allPages(account: Account, query: string): Promise<FeedItem[]> {
        const items: FeedItem[] = [];
        let response = await feed(account, `?${query}`);
        items.push(...response.body.items);
        while (response.body.nextCursor !== null) {
            response = await feed(account, `?${query}&cursor=${response.body.nextCursor}`);
            expect(response.status).toBe(200);
            items.push(...response.body.items);
        }
        return items;
    }

    it('serves only the documents of the assets held, newest first, with the weight line, the name and the logo', async () => {
        const account: Account = await harness.signUp('learn-held');
        await hold(account, stocks, '80');
        await hold(account, fund, '20');
        await document('stock-old', [stocks], DateUtil.addDays(NOW, -400), 'Resumo antigo');
        await document('fund-new', [fund], hoursAgo(1));
        await document('stock-new', [stocks], hoursAgo(2), 'Resumo novo');
        await document('foreign', [outsider], hoursAgo(1), 'Resumo de fora');

        const response = await feed(account, '?filter=assets');

        expect(response.status).toBe(200);
        expect(response.body.notice).toBe('Isto não é uma recomendação de compra ou venda.');
        expect(documentIds(response.body)).toEqual([docs['fund-new'], docs['stock-new'], docs['stock-old']]);
        expect(response.body.nextCursor).toBeNull();
        expect(response.body.items[0]).toMatchObject({
            symbol: 'LRNB11',
            logoUrl: null,
            summaryAvailable: false,
            summary: 'Resumo indisponível'
        });
        expect(response.body.items[1]).toMatchObject({
            type: 'document',
            symbol: 'LRNA3',
            logoUrl: LOGO,
            summary: 'Resumo novo',
            summaryAvailable: true,
            weightLine: 'LRNA3 é 80% da sua carteira.'
        });
        expect(response.body.items[1]?.date?.startsWith(hoursAgo(2).toISOString().slice(0, 13))).toBe(true);
    });

    it('with the holder of a person, only the documents of her assets; another account sees nothing', async () => {
        const account: Account = await harness.signUp('learn-holder');
        const ana: Account = await asRole(harness, account, 'editor');
        const stranger: Account = await harness.signUp('learn-stranger');
        await hold(account, stocks, '10', ana.user.id);
        await hold(account, fund, '10', null);
        await document('stock-doc', [stocks], hoursAgo(1));
        await document('fund-doc', [fund], hoursAgo(2));

        const forAna = await feed(account, `?filter=assets&holder=${ana.user.id}`);
        const forAll = await feed(account, '?filter=assets&holder=all');
        const forStranger = await feed(stranger, '?filter=assets');

        expect(documentIds(forAna.body)).toEqual([docs['stock-doc']]);
        expect(documentIds(forAll.body)).toEqual([docs['fund-doc']]);
        expect(forStranger.body).toMatchObject({ items: [], nextCursor: null });
    });

    it('pages every document and material once, with one material after every 4 documents', async () => {
        const account: Account = await harness.signUp('learn-pages');
        await hold(account, stocks, '10');
        for (let index: number = 0; index < 9; index += 1) {
            await document(`d${String(index)}`, [stocks], hoursAgo(index + 1));
        }

        const items: FeedItem[] = await allPages(account, 'limit=7');
        const suggested: number = items.filter(
            (item: FeedItem): boolean => item.suggestion !== undefined && item.suggestion !== null
        ).length;
        const kinds: string[] = items.slice(suggested, suggested + 10).map((item: FeedItem): string => item.type);
        const ids: string[] = items.map((item: FeedItem): string => item.id);

        expect(new Set(ids).size).toBe(ids.length);
        expect(documentIds({ notice: '', items, nextCursor: null })).toHaveLength(9);
        expect(items.filter((item: FeedItem): boolean => item.type === 'study')).toHaveLength(38);
        expect(kinds).toEqual([
            'document',
            'document',
            'document',
            'document',
            'study',
            'document',
            'document',
            'document',
            'document',
            'study'
        ]);
    });

    it('finds by the ticker held and by the text of the document, without accents', async () => {
        const account: Account = await harness.signUp('learn-search');
        await hold(account, stocks, '10');
        await hold(account, fund, '10');
        await document('fund-doc', [fund], hoursAgo(1));
        await document('stock-doc', [stocks], hoursAgo(2), 'Comunicação sobre dividendos');

        const byTicker = await feed(account, '?filter=assets&q=lrnb');
        const byText = await feed(account, '?q=COMUNICACAO');

        expect(documentIds(byTicker.body)).toEqual([docs['fund-doc']]);
        expect(documentIds(byText.body)).toEqual([docs['stock-doc']]);
        expect(byText.body.items.some((item: FeedItem): boolean => item.suggestion !== undefined && item.suggestion !== null)).toBe(false);
    });

    it('an account without assets gets only materials, and with filter=assets an empty list', async () => {
        const account: Account = await harness.signUp('learn-empty');

        const all = await feed(account);
        const assets = await feed(account, '?filter=assets');

        expect(all.status).toBe(200);
        expect(all.body.items).toHaveLength(20);
        expect(all.body.items.every((item: FeedItem): boolean => item.type === 'study')).toBe(true);
        const every: FeedItem[] = await allPages(account, 'limit=50');
        expect(every).toHaveLength(38);
        expect(
            every.filter((item: FeedItem): boolean => item.imageUrl?.startsWith('https://cdn.borainvestir.b3.com.br/') === true)
        ).toHaveLength(9);
        expect(assets.body).toMatchObject({ items: [], nextCursor: null });
    });

    it('refuses a cursor it did not issue, a short search and a limit over 50, and requires login', async () => {
        const account: Account = await harness.signUp('learn-invalid');

        const cursor = await harness.call<ProblemBody>(account.token, 'GET', '/learn/feed?cursor=lixo');

        expect(cursor.status).toBe(400);
        expect(cursor.body.type).toBe('learn_feed.invalid_cursor');
        expect(cursor.body.requestId).toEqual(expect.any(String));
        expect((await feed(account, '?q=a')).status).toBe(400);
        expect((await feed(account, '?limit=51')).status).toBe(400);
        expect((await feed(account, '?filter=news')).status).toBe(400);
        expect((await feed(account, '?q=%20%20')).status).toBe(200);
        expect((await harness.call(null, 'GET', '/learn/feed')).status).toBe(401);
    });

    describe('monthly posts', () => {
        it('places the October and November reviews by their dates and pages them once', async () => {
            const account: Account = await harness.signUp('learn-posts');
            await hold(account, stocks, '10');
            await document('newest', [stocks], hoursAgo(1));
            await document('between', [stocks], DateUtil.addDays(NOW, -20));
            await document('oldest', [stocks], DateUtil.addDays(NOW, -50));
            const november: string = await monthlyReview(account, '2026-11', DateUtil.addDays(NOW, -10), 1.5);
            const october: string = await monthlyReview(account, '2026-10', DateUtil.addDays(NOW, -40), null);

            const firstPage = await feed(account, '?filter=assets&limit=2');
            const everything: FeedItem[] = await allPages(account, 'filter=assets&limit=2');

            expect(everything.map((item: FeedItem): string => item.id)).toEqual([
                docs['newest'],
                november,
                docs['between'],
                october,
                docs['oldest']
            ]);
            expect(firstPage.body.items[1]).toMatchObject({
                type: 'review',
                month: '2026-11',
                returnPct: 1.5,
                topMover: { symbol: 'LRNB11', variationPct: -4 },
                incomeMinor: 1234
            });
            expect(everything.find((item: FeedItem): boolean => item.id === october)).toMatchObject({ returnPct: null });
        });

        it('has no post with filter=study, holder=all or the holder of a person, and another account sees none', async () => {
            const account: Account = await harness.signUp('learn-posts-hidden');
            const ana: Account = await asRole(harness, account, 'editor');
            const stranger: Account = await harness.signUp('learn-posts-stranger');
            await hold(account, stocks, '10');
            await monthlyReview(account, '2026-11', DateUtil.addDays(NOW, -10), 1.5);
            const isPost = (item: FeedItem): boolean => item.type === 'review';

            const study: FeedItem[] = await allPages(account, 'filter=study&limit=50');
            const all = await feed(account, '?holder=all&filter=assets');
            const person = await feed(account, `?holder=${ana.user.id}&filter=assets`);
            const strangers = await feed(stranger, '?filter=assets');
            const mine = await feed(account, '?filter=assets');

            expect(study.some(isPost)).toBe(false);
            expect(all.body.items.some(isPost)).toBe(false);
            expect(person.body.items.some(isPost)).toBe(false);
            expect(strangers.body.items).toEqual([]);
            expect(mine.body.items.filter(isPost)).toHaveLength(1);
        });

        it('is found by raio-x and by the month name', async () => {
            const account: Account = await harness.signUp('learn-posts-search');
            await hold(account, stocks, '10');
            await document('doc', [stocks], hoursAgo(1));
            const november: string = await monthlyReview(account, '2026-11', DateUtil.addDays(NOW, -10), 1.5);
            await monthlyReview(account, '2026-10', DateUtil.addDays(NOW, -40), 0.5);

            const byName = await feed(account, '?filter=assets&q=raio-x');
            const byMonth = await feed(account, '?filter=assets&q=novembro');

            expect(byName.body.items.map((item: FeedItem): string => item.type)).toEqual(['review', 'review']);
            expect(byMonth.body.items.map((item: FeedItem): string => item.id)).toEqual([november]);
        });
    });
});

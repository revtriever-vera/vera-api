import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AddressInfo, Server } from 'node:net';
import { afterAll, assert, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { LlmPort } from '../../src/core/llm/llm.port';
import { AlphaVantageQuoteDriver } from '../../src/modules/market-data/drivers/alphavantage-quote.driver';
import { CoinGeckoQuoteDriver } from '../../src/modules/market-data/drivers/coingecko-quote.driver';
import { FinnhubQuoteDriver } from '../../src/modules/market-data/drivers/finnhub-quote.driver';
import { TwelveDataQuoteDriver } from '../../src/modules/market-data/drivers/twelvedata-quote.driver';
import { IndexSyncApplication } from '../../src/modules/fixed-income/application/index-sync.application';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import { PortfolioHistoryRebuildApplication } from '../../src/modules/portfolio-watch/application/portfolio-history-rebuild.application';
import { PortfolioWatchSnapshotApplication } from '../../src/modules/portfolio-watch/application/portfolio-watch-snapshot.application';
import { PortfolioMonthlySnapshotDomain } from '../../src/modules/portfolio-watch/domain/portfolio-monthly-snapshot.domain';
import { MonthlySnapshotEntry } from '../../src/modules/portfolio-watch/domain/portfolio-watch.types';
import { EvolutionResponse, evolutionResponseSchema } from '../../src/modules/portfolio-watch/validation/portfolio-evolution.schemas';
import { DeclaredPositionsService } from '../../src/modules/positions/services/declared-positions.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { monthEndOf, shiftMonth } from '../../src/shared/utils/month.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedQuote } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

process.env['FIXED_INCOME_INDEX_DRIVER'] = 'mock';

const TODAY: string = DateUtil.todayInBrazil();
const CURRENT_MONTH: string = TODAY.slice(0, 7);
const FIRST_OF_MONTH: Date = new Date(`${CURRENT_MONTH}-01T07:00:00Z`);
const B3_SAMPLES: string = join(__dirname, '../fixtures/investment-import/generated/b3');
const B3_SYMBOLS: readonly string[] = ['PETR4', 'VALE3', 'ITUB4', 'BOVA11', 'HGLG11', 'AAPL34', 'XPML11', 'IVVB11'];
const REBUILD_REQUESTED: string = 'portfolio-history.rebuild.requested';

type Point = EvolutionResponse['points'][number];

interface LineBody {
    readonly lineId: string;
    readonly status: string;
    readonly reason: string | null;
}

interface PreviewBody {
    readonly previewId: string;
    readonly operations: LineBody[];
}

function stripped(file: string, drop: readonly string[] = []): Buffer {
    const rows: string[] = readFileSync(join(B3_SAMPLES, file), 'utf8')
        .split('\n')
        .filter((row: string): boolean => row.trim() !== '' && !drop.some((needle: string): boolean => row.includes(needle)));
    return Buffer.from(rows.join('\n'), 'utf8');
}

function expectClosing(points: readonly Point[], previousTotal: number = 0): void {
    let previous: number = previousTotal;
    for (const point of points) {
        expect(point.totalMinor - previous, point.date).toBe(point.contributionMinor + point.appreciationMinor);
        expect(
            point.byClass.reduce((sum: number, item) => sum + item.valueMinor, 0),
            point.date
        ).toBe(point.totalMinor);
        expect(
            point.contributionByClass.reduce((sum: number, item) => sum + item.contributionMinor, 0),
            point.date
        ).toBe(point.contributionMinor);
        previous = point.totalMinor;
    }
}

describe('série da evolução do patrimônio', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let origin: string;
    const assetIds: Record<string, string> = {};
    const paidCalls: MockInstance[] = [];

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('portfolio_evolution', publisher);
        const address: AddressInfo = (harness.app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
        for (const symbol of B3_SYMBOLS) {
            assetIds[symbol] = await insertAsset(symbol, 'B3', 'brapi', 'BRL');
            await seedQuote(harness, assetIds[symbol], '40', 'BRL', 'brapi', TODAY);
        }
        assetIds['AAPL'] = await insertAsset('AAPL', 'US', 'us_equities', 'USD');
        for (const driver of [FinnhubQuoteDriver, TwelveDataQuoteDriver, AlphaVantageQuoteDriver, CoinGeckoQuoteDriver]) {
            paidCalls.push(vi.spyOn(driver.prototype, 'fetchBatch'));
        }
        paidCalls.push(vi.spyOn(harness.app.get(LlmPort, { strict: false }), 'generate'));
    });

    afterAll(async () => {
        await harness.stop();
    });

    beforeEach(() => {
        publisher.published.length = 0;
    });

    async function insertAsset(symbol: string, market: string, provider: string, currency: string): Promise<string> {
        const id: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
             VALUES ($1,$2,$3,$3,$3,'stock','acoes_br','acoes_br',$4,$5,0)`,
            [id, market, symbol, currency, provider]
        );
        return id;
    }

    async function importFile(account: Account, file: Buffer, name: string, positionMode: string = 'history_only'): Promise<void> {
        const form: FormData = new FormData();
        form.append('file', new Blob([new Uint8Array(file)]), name);
        const response: Response = await fetch(`${origin}/investment-imports/preview`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${account.token}` }
        });
        expect(response.status).toBe(200);
        const preview: PreviewBody = (await response.json()) as PreviewBody;
        const edits: Record<string, unknown>[] = [
            ...preview.operations
                .filter((line: LineBody): boolean => line.status === 'blocked')
                .map((line: LineBody) => ({ lineId: line.lineId, skip: true })),
            ...preview.operations
                .filter((line: LineBody): boolean => line.status !== 'blocked' && line.reason === 'position_mode_required')
                .map((line: LineBody) => ({ lineId: line.lineId, positionMode }))
        ];
        const committed = await harness.call<{ importId: string }>(account.token, 'POST', '/investment-imports', {
            previewId: preview.previewId,
            edits
        });
        expect(committed.status, JSON.stringify(committed.body)).toBe(201);
    }

    async function rebuild(account: Account): Promise<void> {
        const application: PortfolioHistoryRebuildApplication = harness.app.get(PortfolioHistoryRebuildApplication, { strict: false });
        await harness.inCompany(account.company.id, async () => {
            await application.schedule(account.company.id);
            await application.rebuild(account.company.id);
        });
    }

    async function evolution(account: Account, query: string = ''): Promise<EvolutionResponse> {
        const response = await harness.call<EvolutionResponse>(account.token, 'GET', `/portfolio/evolution${query}`);
        expect(response.status, JSON.stringify(response.body)).toBe(200);
        return evolutionResponseSchema.parse(response.body);
    }

    async function markReady(account: Account): Promise<void> {
        await harness.pg.query(
            `INSERT INTO "PortfolioHistoryRebuilds" ("id","companyId","status","requestedAt","finishedAt") VALUES ($1,$2,'ready',now(),now())
             ON CONFLICT ("companyId") DO UPDATE SET "status" = 'ready', "finishedAt" = now()`,
            [crypto.randomUUID(), account.company.id]
        );
    }

    async function liveRow(account: Account, month: string, assetId: string, valueMinor: number, quality: string): Promise<void> {
        await harness.pg.query(
            `INSERT INTO "PortfolioMonthlySnapshots" ("id","companyId","month","assetId","holdingKind","classId","quantity","price","priceDate","valueMinor","currency","source","priceQuality")
             VALUES ($1,$2,$3,$4,'position',NULL,'10',NULL,NULL,$5,'BRL','live',$6)`,
            [crypto.randomUUID(), account.company.id, month, assetId, valueMinor, quality]
        );
    }

    it('com as planilhas da B3: um ponto por mês desde a primeira operação, cada ponto fecha ao centavo e o último é o total da Visão geral', async () => {
        const account: Account = await harness.signUp('evolution-b3');
        await importFile(account, stripped('b3-negociacao.csv'), 'negociacao.csv');
        await importFile(account, stripped('b3-movimentacao.csv', ['CDB-EX', 'DEB-EX']), 'movimentacao.csv');
        await rebuild(account);

        const body: EvolutionResponse = await evolution(account);
        const overview = await harness.call<{
            totalMinor: number;
            classes: { classId: string; valueMinor: number }[];
            unclassifiedMinor: number;
        }>(account.token, 'GET', '/portfolio/overview');

        expect(body.status).toBe('ready');
        expect(body.points[0]).toMatchObject({ kind: 'month', month: '2025-03', date: '2025-02-28' });
        expect(body.points.filter((point: Point) => point.kind === 'month').at(-1)?.month).toBe(CURRENT_MONTH);
        const today: Point = body.points.at(-1) as Point;
        expect(today).toMatchObject({ kind: 'today', month: null, date: TODAY, totalMinor: overview.body.totalMinor });
        expect(today.totalMinor).toBeGreaterThan(0);
        for (const item of overview.body.classes) {
            expect(today.byClass.find((value) => value.classId === item.classId)?.valueMinor ?? 0).toBe(item.valueMinor);
        }
        expectClosing(body.points);
        expect(body.period).toMatchObject({ startMinor: body.points[0]?.totalMinor, endMinor: today.totalMinor });
        expect((body.period?.endMinor ?? 0) - (body.period?.startMinor ?? 0)).toBe(
            (body.period?.contributionMinor ?? 0) + (body.period?.appreciationMinor ?? 0)
        );
        expect(body.firstContribution?.month).toBe('2025-02');
        expect(body.firstContribution?.totalMinor).toBeGreaterThan(0);
        const valued = body.ranking.filter((item) => item.startMinor !== 0 || item.endMinor !== 0 || item.contributionMinor !== 0);
        expect(valued.length).toBeGreaterThan(0);
        expect(body.ranking.slice(0, valued.length)).toEqual(valued);
        expect(valued.map((item) => item.variationMinor)).toEqual(
            valued.map((item) => item.variationMinor).sort((left, right) => right - left)
        );

        const window: EvolutionResponse = await evolution(account, `?from=${shiftMonth(CURRENT_MONTH, -2)}`);
        expect(window.points.map((point: Point) => point.date)).toEqual([
            monthEndOf(shiftMonth(CURRENT_MONTH, -3)),
            monthEndOf(shiftMonth(CURRENT_MONTH, -2)),
            monthEndOf(shiftMonth(CURRENT_MONTH, -1)),
            TODAY
        ]);
        expect(window.period?.startMinor).toBe(window.points[0]?.totalMinor);
    });

    it('desdobro depois de uma venda: o fator vem da posição na data do evento, o último mês fecha com a Visão geral e não nasce aporte nem valorização sem operação', async () => {
        const account: Account = await harness.signUp('evolution-split');
        await importFile(account, stripped('b3-negociacao.csv'), 'negociacao.csv', 'add');
        await importFile(account, stripped('b3-movimentacao.csv', ['CDB-EX', 'DEB-EX']), 'movimentacao.csv', 'add');
        await rebuild(account);
        const itub: string = assetIds['ITUB4'] as string;

        const split = await harness.pg.query<{ quantity: string }>(
            `SELECT "quantity"::text AS "quantity" FROM "InvestmentOperations" WHERE "companyId" = $1 AND "assetId" = $2 AND "kind" = 'split'`,
            [account.company.id, itub]
        );
        expect(split.rows.map((row) => Number(row.quantity))).toEqual([1.5]);
        const months = await harness.pg.query<{ month: string; quantity: string; valueMinor: string; priceQuality: string }>(
            `SELECT "month", "quantity"::text AS "quantity", "valueMinor"::text AS "valueMinor", "priceQuality"
             FROM "PortfolioMonthlySnapshots" WHERE "companyId" = $1 AND "assetId" = $2 AND "source" = 'rebuilt' ORDER BY "month"`,
            [account.company.id, itub]
        );
        const byMonth: Map<string, { quantity: number; valueMinor: number; priceQuality: string }> = new Map(
            months.rows.map((row) => [
                row.month,
                { quantity: Number(row.quantity), valueMinor: Number(row.valueMinor), priceQuality: row.priceQuality }
            ])
        );
        expect(byMonth.get('2025-12')?.quantity).toBe(200);
        expect(byMonth.get('2026-01')?.quantity).toBe(300);
        expect(byMonth.get('2026-08')?.quantity).toBe(300);
        expect(months.rows.at(-1)?.month).toBe(CURRENT_MONTH);
        expect(Number(months.rows.at(-1)?.quantity)).toBe(400);
        expect(byMonth.get('2026-01')?.valueMinor).toBe(byMonth.get('2025-12')?.valueMinor);

        const body: EvolutionResponse = await evolution(account);
        expectClosing(body.points);
        expect(body.points.at(-1)?.contributionMinor).toBe(0);
        expect(body.points.reduce((sum: number, point: Point) => sum + point.contributionMinor, 0)).toBe(6_359_185);
    });

    it('um mês com ativo sem preço tira o ativo do valor e do aporte e conta missingCount = 1', async () => {
        const account: Account = await harness.signUp('evolution-missing');
        expect(
            (await harness.call(account.token, 'POST', '/positions', { assetId: assetIds['PETR4'], quantity: '10', averagePrice: '30' }))
                .status
        ).toBe(201);
        expect(
            (await harness.call(account.token, 'POST', '/positions', { assetId: assetIds['AAPL'], quantity: '2', averagePrice: '150' }))
                .status
        ).toBe(201);
        const previous: string = shiftMonth(CURRENT_MONTH, -1);
        await liveRow(account, previous, assetIds['PETR4'] as string, 30_000, 'exact');
        await liveRow(account, CURRENT_MONTH, assetIds['PETR4'] as string, 35_000, 'exact');
        await liveRow(account, CURRENT_MONTH, assetIds['AAPL'] as string, 0, 'missing');
        await markReady(account);

        const body: EvolutionResponse = await evolution(account);

        expect(body.status).toBe('ready');
        expect(body.points.map((point: Point) => [point.kind, point.totalMinor, point.quality.missingCount])).toEqual([
            ['month', 30_000, 0],
            ['month', 35_000, 1],
            ['today', 40_000, 1]
        ]);
        expectClosing(body.points);
        expect(body.points[2]).toMatchObject({ contributionMinor: 30_000, appreciationMinor: -25_000 });
        expect(publisher.ofType(REBUILD_REQUESTED)).toEqual([]);
    });

    async function snapshotRowsOf(account: Account, month: string): Promise<{ assetId: string; source: string; valueMinor: string }[]> {
        const result = await harness.pg.query<{ assetId: string; source: string; valueMinor: string }>(
            `SELECT "assetId","source","valueMinor" FROM "PortfolioMonthlySnapshots" WHERE "companyId" = $1 AND "month" = $2 ORDER BY "assetId"`,
            [account.company.id, month]
        );
        return result.rows;
    }

    async function completeLive(account: Account, month: string): Promise<MonthlySnapshotEntry[]> {
        const domain: PortfolioMonthlySnapshotDomain = harness.app.get(PortfolioMonthlySnapshotDomain, { strict: false });
        return harness.inCompany(account.company.id, async () => domain.completeLiveEntriesOf(month));
    }

    it('declarar saldo e retirá-lo após o fechamento muda só o patrimônio atual, sem ganho nem perda na Evolução', async () => {
        const account: Account = await harness.signUp('evolution-declared');
        const assetId = assetIds['PETR4'];
        expect((await harness.call(account.token, 'POST', '/positions', { assetId, quantity: '10', averagePrice: '30' })).status).toBe(201);
        await markReady(account);
        const before: EvolutionResponse = await evolution(account);
        const declarations: DeclaredPositionsService = harness.app.get(DeclaredPositionsService, { strict: false });
        await harness.inCompany(account.company.id, async () =>
            declarations.save([
                {
                    classKey: null,
                    data: {
                        product: 'CDB',
                        institution: null,
                        amountCents: 90_000,
                        currency: 'BRL',
                        typeGroup: 'fixed_income',
                        assetId: null
                    }
                }
            ])
        );

        const overview = await harness.call(account.token, 'GET', '/portfolio/overview');
        expect(overview.body).toMatchObject({ totalMinor: 130_000 });
        const mixed: EvolutionResponse = await evolution(account);
        expect(mixed.points).toEqual(before.points);
        expect(mixed.simulation).toEqual(before.simulation);

        const snapshot: PortfolioWatchSnapshotApplication = harness.app.get(PortfolioWatchSnapshotApplication, { strict: false });
        await harness.inCompany(account.company.id, async () =>
            snapshot.snapshotCompany(account.company.id, CURRENT_MONTH, FIRST_OF_MONTH)
        );
        expect(await snapshotRowsOf(account, CURRENT_MONTH)).toEqual([{ assetId, source: 'live', valueMinor: '40000' }]);
        const closed: EvolutionResponse = await evolution(account);
        const holdings = await harness.call<{ data: { id: string; declared?: boolean }[] }>(account.token, 'GET', '/portfolio/holdings');
        const id = holdings.body.data.find((row) => row.declared)?.id;
        assert.isDefined(id);
        expect((await harness.call(account.token, 'DELETE', `/positions/${id}`)).status).toBe(204);
        expect((await harness.call(account.token, 'GET', '/portfolio/overview')).body).toMatchObject({ totalMinor: 40_000 });
        expect((await evolution(account)).points).toEqual(closed.points);
    });

    it('título com aplicação antiga e operação antiga importada depois da foto ao vivo entram no mês da foto, as contas fecham, Hoje não ganha valorização falsa e o Raio-X segue com a foto', async () => {
        const sync: IndexSyncApplication = harness.app.get(IndexSyncApplication, { strict: false });
        await sync.syncWindow({ series: 'cdi_daily', from: addDays(TODAY, -400), to: TODAY });
        const account: Account = await harness.signUp('evolution-title-after-live');
        await importFile(account, stripped('b3-negociacao.csv', ['HGLG11']), 'negociacao.csv');
        await rebuild(account);
        const snapshot: PortfolioWatchSnapshotApplication = harness.app.get(PortfolioWatchSnapshotApplication, { strict: false });
        expect(
            await harness.inCompany(account.company.id, async () =>
                snapshot.snapshotCompany(account.company.id, CURRENT_MONTH, FIRST_OF_MONTH)
            )
        ).toBeGreaterThan(0);
        const liveBefore: { assetId: string; source: string; valueMinor: string }[] = await snapshotRowsOf(account, CURRENT_MONTH);
        const reviewBefore: MonthlySnapshotEntry[] = await completeLive(account, CURRENT_MONTH);
        expect(reviewBefore).toHaveLength(liveBefore.length);

        const title = await harness.call<{ id: string }>(account.token, 'POST', '/fixed-income/titles', {
            kind: 'cdb',
            name: 'CDB Banco',
            indexer: 'cdi_percent',
            rateBps: 11000,
            appliedMinor: 1_500_000,
            appliedAt: addDays(TODAY, -300),
            maturityDate: addDays(TODAY, 900)
        });
        expect(title.status).toBe(201);
        const header: string = stripped('b3-negociacao.csv').toString('utf8').split('\n')[0] as string;
        const oldTrade: string = stripped('b3-negociacao.csv')
            .toString('utf8')
            .split('\n')
            .find((row: string) => row.includes('HGLG11')) as string;
        await importFile(account, Buffer.from(`${header}\n${oldTrade}`, 'utf8'), 'negociacao-hglg11.csv');
        await rebuild(account);

        const body: EvolutionResponse = await evolution(account);
        expectClosing(body.points);
        const months: Point[] = body.points.filter((point: Point) => point.kind === 'month');
        const live: Point = months.at(-1) as Point;
        const today: Point = body.points.at(-1) as Point;
        expect(live.month).toBe(CURRENT_MONTH);

        const rows: { assetId: string; source: string; valueMinor: string }[] = await snapshotRowsOf(account, CURRENT_MONTH);
        expect(rows.filter((row) => row.source === 'live')).toEqual(liveBefore);
        const titleRow = rows.find((row) => row.assetId === title.body.id);
        expect(titleRow?.source).toBe('rebuilt');
        expect(Number(titleRow?.valueMinor)).toBeGreaterThan(1_500_000);
        const importedRow = rows.find((row) => row.assetId === assetIds['HGLG11']);
        expect(importedRow?.source).toBe('rebuilt');
        const liveTotal: number = liveBefore.reduce((sum: number, row) => sum + Number(row.valueMinor), 0);
        expect(live.totalMinor).toBe(liveTotal + Number(titleRow?.valueMinor) + Number(importedRow?.valueMinor));
        const holdings = await harness.call<{ data: { id: string; assetId: string | null; valueMinor: number }[] }>(
            account.token,
            'GET',
            '/portfolio/holdings'
        );
        const titleToday: number = holdings.body.data.find((item) => item.id === title.body.id)?.valueMinor ?? 0;
        const importedToday: number = holdings.body.data.find((item) => item.assetId === assetIds['HGLG11'])?.valueMinor ?? 0;
        expect(today.contributionMinor).toBe(0);
        expect(today.appreciationMinor).toBe(titleToday - Number(titleRow?.valueMinor) + importedToday - Number(importedRow?.valueMinor));
        expect(await completeLive(account, CURRENT_MONTH)).toEqual(reviewBefore);
    });

    it('operação antiga somada a um ativo que a foto ao vivo já tem entra no mês da foto pelo preço da foto, sem valorização falsa em Hoje e com o Raio-X igual', async () => {
        const account: Account = await harness.signUp('evolution-add-after-live');
        await importFile(account, stripped('b3-negociacao.csv'), 'negociacao.csv');
        await rebuild(account);
        const snapshot: PortfolioWatchSnapshotApplication = harness.app.get(PortfolioWatchSnapshotApplication, { strict: false });
        expect(
            await harness.inCompany(account.company.id, async () =>
                snapshot.snapshotCompany(account.company.id, CURRENT_MONTH, FIRST_OF_MONTH)
            )
        ).toBeGreaterThan(0);
        const liveBefore: { assetId: string; source: string; valueMinor: string }[] = await snapshotRowsOf(account, CURRENT_MONTH);
        const reviewBefore: MonthlySnapshotEntry[] = await completeLive(account, CURRENT_MONTH);
        const before: EvolutionResponse = await evolution(account);
        const todayBefore: Point = before.points.at(-1) as Point;
        const photographed = reviewBefore.find((entry: MonthlySnapshotEntry) => entry.assetId === assetIds['HGLG11']);
        expect(Number(photographed?.quantity)).toBe(60);

        const header: string = stripped('b3-negociacao.csv').toString('utf8').split('\n')[0] as string;
        const oldTrade: string = '10/03/2025;Compra;Mercado à Vista;-;CORRETORA EXEMPLO;HGLG11;30;150;4500';
        await importFile(account, Buffer.from(`${header}\n${oldTrade}`, 'utf8'), 'negociacao-hglg11-antiga.csv', 'add');
        const holdings = await harness.call<{ data: { assetId: string | null; quantity: string | null }[] }>(
            account.token,
            'GET',
            '/portfolio/holdings'
        );
        expect(Number(holdings.body.data.find((item) => item.assetId === assetIds['HGLG11'])?.quantity)).toBe(90);
        await rebuild(account);

        const body: EvolutionResponse = await evolution(account);
        expectClosing(body.points);
        const live: Point = body.points.filter((point: Point) => point.kind === 'month').at(-1) as Point;
        const today: Point = body.points.at(-1) as Point;
        expect(live.month).toBe(CURRENT_MONTH);
        expect(today.contributionMinor).toBe(0);
        expect(today.appreciationMinor).toBe(todayBefore.appreciationMinor);
        const rows: { assetId: string; source: string; valueMinor: string }[] = await snapshotRowsOf(account, CURRENT_MONTH);
        expect(rows.filter((row) => row.source === 'live')).toEqual(liveBefore);
        const liveTotal: number = liveBefore.reduce((sum: number, row) => sum + Number(row.valueMinor), 0);
        expect(live.totalMinor).toBe(liveTotal + (photographed?.valueMinor ?? 0) / 2);
        expect(await completeLive(account, CURRENT_MONTH)).toEqual(reviewBefore);
    });

    it('conta sem nada devolve empty sem erro; com posição e sem reconstrução pede uma e responde building até ela rodar', async () => {
        const account: Account = await harness.signUp('evolution-building');
        expect(await evolution(account)).toMatchObject({ status: 'empty', points: [], period: null, ranking: [], firstContribution: null });
        expect(publisher.ofType(REBUILD_REQUESTED)).toEqual([]);

        expect(
            (await harness.call(account.token, 'POST', '/positions', { assetId: assetIds['VALE3'], quantity: '5', averagePrice: '50' }))
                .status
        ).toBe(201);
        await harness.pg.query(`DELETE FROM "PortfolioHistoryRebuilds" WHERE "companyId" = $1`, [account.company.id]);
        publisher.published.length = 0;

        const first: EvolutionResponse = await evolution(account);
        expect(first.status).toBe('building');
        expect(first.firstContribution).toEqual({ month: CURRENT_MONTH, totalMinor: 25_000 });
        expect(publisher.ofType(REBUILD_REQUESTED)).toHaveLength(1);
        expect((await evolution(account)).status).toBe('building');
        expect(publisher.ofType(REBUILD_REQUESTED)).toHaveLength(1);

        await rebuild(account);
        expect((await evolution(account)).status).toBe('ready');
    });

    it('o papel Leitura lê a série, e um mês inválido ou from depois de to é 400', async () => {
        const owner: Account = await harness.signUp('evolution-viewer');
        const viewer: Account = await asRole(harness, owner, 'viewer');

        expect((await harness.call(viewer.token, 'GET', '/portfolio/evolution')).status).toBe(200);
        expect((await harness.call(owner.token, 'GET', '/portfolio/evolution?from=2026-13')).status).toBe(400);
        expect((await harness.call(owner.token, 'GET', '/portfolio/evolution?from=2026-05&to=2026-04')).status).toBe(400);
        expect((await harness.call(null, 'GET', '/portfolio/evolution')).status).toBe(401);
    });

    it('nenhuma chamada ao modelo nem a provedor pago', () => {
        for (const spy of paidCalls) {
            expect(spy).not.toHaveBeenCalled();
        }
    });
});

import { AddressInfo, Server } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { LlmPort } from '../../src/core/llm/llm.port';
import { IndexSyncApplication } from '../../src/modules/fixed-income/application/index-sync.application';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import { AlphaVantageQuoteDriver } from '../../src/modules/market-data/drivers/alphavantage-quote.driver';
import { CoinGeckoQuoteDriver } from '../../src/modules/market-data/drivers/coingecko-quote.driver';
import { FinnhubQuoteDriver } from '../../src/modules/market-data/drivers/finnhub-quote.driver';
import { TwelveDataQuoteDriver } from '../../src/modules/market-data/drivers/twelvedata-quote.driver';
import { PortfolioHistoryRebuildApplication } from '../../src/modules/portfolio-watch/application/portfolio-history-rebuild.application';
import {
    HistoryRebuildView,
    PortfolioHistoryStatusService
} from '../../src/modules/portfolio-watch/services/portfolio-history-status.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { monthEndOf, monthsFromTo, shiftMonth } from '../../src/shared/utils/month.util';
import { Account, AllocationHarness } from './support/allocation-harness';
import { CapturingPublisher } from './support/queue';

process.env['FIXED_INCOME_INDEX_DRIVER'] = 'mock';

const TODAY: string = DateUtil.todayInBrazil();
const CURRENT_MONTH: string = TODAY.slice(0, 7);
const B3_SAMPLES: string = join(__dirname, '../fixtures/investment-import/generated/b3');
const B3_SYMBOLS: readonly string[] = ['PETR4', 'VALE3', 'ITUB4', 'BOVA11', 'HGLG11', 'AAPL34', 'XPML11', 'IVVB11'];
const HOLDINGS_CHANGED: string = 'portfolio.holdings.changed';
const REBUILD_REQUESTED: string = 'portfolio-history.rebuild.requested';

interface SnapshotRow {
    readonly month: string;
    readonly assetId: string;
    readonly holdingKind: string;
    readonly quantity: string | null;
    readonly price: string | null;
    readonly valueMinor: string;
    readonly source: string;
    readonly priceQuality: string;
    readonly notClosing: boolean;
}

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

describe('reconstrução dos meses passados a partir das operações', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let origin: string;
    const assetIds: Record<string, string> = {};
    const paidCalls: MockInstance[] = [];

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('portfolio_history', publisher);
        const address: AddressInfo = (harness.app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
        const sync: IndexSyncApplication = harness.app.get(IndexSyncApplication, { strict: false });
        await sync.syncWindow({ series: 'cdi_daily', from: addDays(TODAY, -800), to: TODAY });
        await sync.syncWindow({ series: 'ipca_monthly', from: addDays(TODAY, -800), to: TODAY });
        for (const symbol of B3_SYMBOLS) {
            assetIds[symbol] = await insertAsset(symbol, 'B3', symbol, 'brapi', 'acoes_br', 0);
        }
        assetIds['SELIC'] = await insertAsset('Tesouro Selic 2029', 'TESOURO', 'selic:2029-03-01', 'tesouro', 'rf_pos', 2);
        assetIds['FUNDO'] = await insertAsset('Fundo Exemplo', 'CVM', '11111111000191', 'cvm', 'rf_pos', 6);
        assetIds['BTC'] = await insertAsset('Bitcoin', 'CRYPTO', 'bitcoin', 'coingecko', 'cripto', 8, 'USD');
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

    async function insertAsset(
        symbol: string,
        market: string,
        externalId: string,
        provider: string,
        classKey: string,
        decimals: number,
        currency: string = 'BRL'
    ): Promise<string> {
        const id: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
             VALUES ($1,$2,$3,$4,$4,'stock','acoes_br',$5,$6,$7,$8)`,
            [id, market, externalId, symbol, classKey, currency, provider, decimals]
        );
        return id;
    }

    async function importFile(account: Account, file: Buffer, name: string): Promise<string> {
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
                .map((line: LineBody) => ({ lineId: line.lineId, positionMode: 'history_only' }))
        ];
        const committed = await harness.call<{ importId: string }>(account.token, 'POST', '/investment-imports', {
            previewId: preview.previewId,
            edits
        });
        expect(committed.status, JSON.stringify(committed.body)).toBe(201);
        return committed.body.importId;
    }

    async function importB3(account: Account): Promise<{ negotiation: string; movement: string }> {
        const negotiation: string = await importFile(account, stripped('b3-negociacao.csv'), 'negociacao.csv');
        const movement: string = await importFile(account, stripped('b3-movimentacao.csv', ['CDB-EX', 'DEB-EX']), 'movimentacao.csv');
        return { negotiation, movement };
    }

    async function rebuild(account: Account): Promise<number> {
        const application: PortfolioHistoryRebuildApplication = harness.app.get(PortfolioHistoryRebuildApplication, { strict: false });
        return harness.inCompany(account.company.id, async () => {
            await application.schedule(account.company.id);
            return application.rebuild(account.company.id);
        });
    }

    async function statusOf(account: Account): Promise<HistoryRebuildView> {
        const service: PortfolioHistoryStatusService = harness.app.get(PortfolioHistoryStatusService, { strict: false });
        return harness.inCompany(account.company.id, async () => service.current());
    }

    async function rowsOf(account: Account): Promise<SnapshotRow[]> {
        const result = await harness.pg.query<SnapshotRow>(
            `SELECT "month","assetId","holdingKind","quantity","price","valueMinor","source","priceQuality","notClosing"
               FROM "PortfolioMonthlySnapshots" WHERE "companyId" = $1 ORDER BY "month","assetId"`,
            [account.company.id]
        );
        return result.rows;
    }

    function rowOf(rows: readonly SnapshotRow[], month: string, assetId: string | undefined): SnapshotRow | undefined {
        return rows.find((row: SnapshotRow): boolean => row.month === month && row.assetId === assetId);
    }

    async function positionsOf(account: Account): Promise<Map<string, number>> {
        const result = await harness.pg.query<{ assetId: string; quantity: string }>(
            `SELECT "assetId", SUM("quantity")::text AS "quantity" FROM "Positions" WHERE "companyId" = $1 AND "deletedAt" IS NULL GROUP BY "assetId"`,
            [account.company.id]
        );
        return new Map(result.rows.map((row) => [row.assetId, Number(row.quantity)]));
    }

    async function addPosition(
        account: Account,
        symbol: string,
        quantity: string,
        monthsAgo: number,
        averagePrice?: string
    ): Promise<string> {
        const created = await harness.call<{ id: string }>(account.token, 'POST', '/positions', {
            assetId: assetIds[symbol],
            quantity,
            averagePrice
        });
        expect(created.status).toBe(201);
        await harness.pg.query(`UPDATE "Positions" SET "createdAt" = now() - make_interval(months => $2) WHERE "id" = $1`, [
            created.body.id,
            monthsAgo
        ]);
        return created.body.id;
    }

    it('as planilhas de exemplo da B3 geram um mês por mês desde a primeira operação e a chave do mês corrente fecha com a posição de hoje', async () => {
        const account: Account = await harness.signUp('history-b3');
        await importB3(account);

        expect(publisher.ofType(HOLDINGS_CHANGED).map((message) => message.payload)).toContainEqual({ companyId: account.company.id });
        const application: PortfolioHistoryRebuildApplication = harness.app.get(PortfolioHistoryRebuildApplication, { strict: false });
        await harness.inCompany(account.company.id, async () => application.schedule(account.company.id));
        expect((await statusOf(account)).building).toBe(true);
        expect(publisher.ofType(REBUILD_REQUESTED).at(-1)?.options).toMatchObject({
            jobId: `portfolio-history-rebuild-${account.company.id}`,
            delayMs: 15_000,
            replaceExisting: true
        });
        const written: number = await harness.inCompany(account.company.id, async () => application.rebuild(account.company.id));
        const rows: SnapshotRow[] = await rowsOf(account);

        const months: string[] = monthsFromTo('2025-03', CURRENT_MONTH);
        expect(written).toBe(months.length);
        expect([...new Set(rows.map((row: SnapshotRow) => row.month))]).toEqual(months);
        expect(rows.every((row: SnapshotRow) => row.source === 'rebuilt' && !row.notClosing)).toBe(true);
        const today: Map<string, number> = await positionsOf(account);
        for (const [assetId, quantity] of today) {
            expect(Number(rowOf(rows, CURRENT_MONTH, assetId)?.quantity ?? 0)).toBe(quantity);
        }
        expect(rowOf(rows, '2025-03', assetIds['PETR4'])).toMatchObject({
            quantity: '200.0000000000',
            valueMinor: '722000',
            priceQuality: 'estimated'
        });
        expect(Number(rowOf(rows, '2025-10', assetIds['ITUB4'])?.quantity)).toBe(200);
        expect(rowOf(rows, shiftMonth(CURRENT_MONTH, 0), assetIds['PETR4'])?.priceQuality).toBe('exact');
        const status: HistoryRebuildView = await statusOf(account);
        expect(status).toMatchObject({ status: 'ready', building: false, monthsWritten: months.length });
    });

    it('desfazer a importação reconstrói, apaga os meses sem ativo e não muda a foto de um mês ao vivo, só completa o que ela não tem e a diferença de quantidade do que ela tem', async () => {
        const account: Account = await harness.signUp('history-undo');
        const imports: { negotiation: string; movement: string } = await importB3(account);
        const liveMonth: string = '2025-06';
        await harness.pg.query(
            `INSERT INTO "PortfolioMonthlySnapshots" ("id","companyId","month","assetId","holdingKind","classId","quantity","price","priceDate","valueMinor","currency","source")
             VALUES ($1,$2,$3,$4,'position',NULL,'1','99',$5,9900,'BRL','live')`,
            [crypto.randomUUID(), account.company.id, liveMonth, assetIds['VALE3'], `${liveMonth}-01`]
        );
        await rebuild(account);
        const photographed: SnapshotRow[] = (await rowsOf(account)).filter((row: SnapshotRow) => row.month === liveMonth);
        expect(photographed.filter((row: SnapshotRow) => row.source === 'live')).toEqual([
            expect.objectContaining({ assetId: assetIds['VALE3'], source: 'live', valueMinor: '9900' })
        ]);
        expect(photographed.length).toBeGreaterThan(1);
        const adjustment: SnapshotRow | undefined = photographed.find(
            (row: SnapshotRow) => row.assetId === assetIds['VALE3'] && row.source === 'rebuilt'
        );
        expect(photographed.filter((row: SnapshotRow) => row.assetId === assetIds['VALE3'])).toHaveLength(2);
        expect(Number(adjustment?.quantity)).toBeGreaterThan(0);
        expect(adjustment).toMatchObject({ price: '99.00000000', priceQuality: 'exact', notClosing: false });
        expect(Number(adjustment?.valueMinor)).toBe(9900 * Number(adjustment?.quantity));
        expect(photographed.filter((row: SnapshotRow) => row.source !== 'live').every((row: SnapshotRow) => row.source === 'rebuilt')).toBe(
            true
        );

        publisher.published.length = 0;
        expect((await harness.call(account.token, 'DELETE', `/investment-imports/${imports.movement}`)).status).toBeLessThan(300);
        expect((await harness.call(account.token, 'DELETE', `/investment-imports/${imports.negotiation}`)).status).toBeLessThan(300);
        expect(publisher.ofType(HOLDINGS_CHANGED)).toHaveLength(2);
        await rebuild(account);

        const rows: SnapshotRow[] = await rowsOf(account);
        expect(rows).toEqual([expect.objectContaining({ month: liveMonth, source: 'live', valueMinor: '9900' })]);
    });

    it('posição criada à mão há 2 meses entra só a partir do mês da criação; editar reconstrói e apagar tira de todos os meses', async () => {
        const account: Account = await harness.signUp('history-manual');
        const positionId: string = await addPosition(account, 'VALE3', '10', 2, '60');
        await rebuild(account);
        const first: SnapshotRow[] = await rowsOf(account);
        const created: string = DateUtil.localDateIn(
            DateUtil.BRAZIL_TIMEZONE,
            new Date(
                (await harness.pg.query<{ createdAt: Date }>(`SELECT "createdAt" FROM "Positions" WHERE "id" = $1`, [positionId])).rows[0]!
                    .createdAt
            )
        );
        const expectedMonths: string[] = monthsFromTo(shiftMonth(created.slice(0, 7), 1), CURRENT_MONTH).filter(
            (month: string) => monthEndOf(shiftMonth(month, -1)) >= created
        );
        expect(first.map((row: SnapshotRow) => row.month)).toEqual(expectedMonths);
        expect(first.every((row: SnapshotRow) => Number(row.quantity) === 10)).toBe(true);

        publisher.published.length = 0;
        expect((await harness.call(account.token, 'PATCH', `/positions/${positionId}`, { quantity: '15' })).status).toBe(200);
        expect(publisher.ofType(HOLDINGS_CHANGED)).toHaveLength(1);
        await rebuild(account);
        expect((await rowsOf(account)).every((row: SnapshotRow) => Number(row.quantity) === 15)).toBe(true);

        expect((await harness.call(account.token, 'DELETE', `/positions/${positionId}`)).status).toBeLessThan(300);
        await rebuild(account);
        expect(await rowsOf(account)).toEqual([]);
    });

    it('Tesouro, fundo e renda fixa recebem o valor exato da fonte na data e a cripto fica sem preço', async () => {
        const account: Account = await harness.signUp('history-sources');
        await addPosition(account, 'SELIC', '2', 4);
        await addPosition(account, 'FUNDO', '100', 4);
        await addPosition(account, 'BTC', '0.5', 4);
        const title = await harness.call<{ id: string }>(account.token, 'POST', '/fixed-income/titles', {
            kind: 'cdb',
            name: 'CDB Banco',
            indexer: 'cdi_percent',
            rateBps: 11000,
            appliedMinor: 10_000_000,
            appliedAt: addDays(TODAY, -150),
            maturityDate: addDays(TODAY, 900)
        });
        expect(title.status).toBe(201);
        expect(publisher.ofType(HOLDINGS_CHANGED).length).toBeGreaterThanOrEqual(4);
        await rebuild(account);
        const rows: SnapshotRow[] = await rowsOf(account);

        expect(rowOf(rows, CURRENT_MONTH, assetIds['SELIC'])).toMatchObject({ valueMinor: '3240000', priceQuality: 'exact' });
        expect(Number(rowOf(rows, CURRENT_MONTH, assetIds['SELIC'])?.price)).toBe(16200);
        expect(rowOf(rows, CURRENT_MONTH, assetIds['FUNDO'])?.priceQuality).toBe('exact');
        expect(rowOf(rows, CURRENT_MONTH, assetIds['BTC'])).toMatchObject({ priceQuality: 'missing', valueMinor: '0', price: null });
        const fixedIncome: SnapshotRow[] = rows.filter((row: SnapshotRow) => row.assetId === title.body.id);
        expect(fixedIncome.length).toBeGreaterThanOrEqual(4);
        expect(fixedIncome.every((row: SnapshotRow) => row.holdingKind === 'fixed_income' && row.priceQuality !== 'missing')).toBe(true);
        expect(Number(fixedIncome.at(-1)?.valueMinor)).toBeGreaterThan(10_000_000);
    });

    it('nenhuma chamada ao modelo nem a provedor pago durante as reconstruções', () => {
        for (const spy of paidCalls) {
            expect(spy).not.toHaveBeenCalled();
        }
    });
});

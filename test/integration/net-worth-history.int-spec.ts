import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { historyWindowOf } from '../../src/modules/net-worth/domain/net-worth-history';
import { NetWorthHistory, netWorthHistorySchema } from '../../src/modules/net-worth/validation/net-worth.schemas';
import { DateUtil } from '../../src/shared/utils/date.util';
import { shiftMonth } from '../../src/shared/utils/month.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';
import { seedPrototypeAssets, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

const TODAY: string = DateUtil.todayInBrazil();
const LAST: string = historyWindowOf(TODAY, 12).at(-1) ?? '';
const PREVIOUS: string = shiftMonth(LAST, -1);
const BEFORE: string = shiftMonth(LAST, -2);
const REBUILD_REQUESTED: string = 'portfolio-history.rebuild.requested';

type Point = NetWorthHistory['points'][number];

interface OverviewBody {
    readonly netMinor: number;
    readonly assetsMinor: number;
    readonly debtsMinor: number;
    readonly investments: { valueMinor: number };
}

describe('evolução mensal do patrimônio líquido', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let assetIds: Record<string, string>;

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('net_worth_history', publisher);
        assetIds = await seedPrototypeAssets(harness);
        await seedUsdRate(harness, '5.42');
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function history(account: Account, query: string = ''): Promise<NetWorthHistory> {
        const response: ApiResponse<NetWorthHistory> = await harness.call<NetWorthHistory>(
            account.token,
            'GET',
            `/net-worth/history${query}`
        );
        expect(response.status, JSON.stringify(response.body)).toBe(200);
        return netWorthHistorySchema.parse(response.body);
    }

    async function create(account: Account, body: Record<string, unknown>): Promise<string> {
        const response: ApiResponse<{ id: string }> = await harness.call<{ id: string }>(account.token, 'POST', '/net-worth/items', body);
        expect(response.status, JSON.stringify(response.body)).toBe(201);
        return response.body.id;
    }

    async function photo(account: Account, month: string, valueMinor: number, currency: string = 'BRL'): Promise<void> {
        await harness.pg.query(
            `INSERT INTO "PortfolioMonthlySnapshots" ("id","companyId","month","assetId","holdingKind","classId","quantity","price","priceDate","valueMinor","currency","source","priceQuality")
             VALUES ($1,$2,$3,$4,'position',NULL,'10',NULL,NULL,$5,$6,'live','exact')`,
            [crypto.randomUUID(), account.company.id, month, assetIds['PETR4'], valueMinor, currency]
        );
    }

    async function photoCount(account: Account): Promise<number> {
        const result = await harness.pg.query<{ count: string }>(
            `SELECT count(*) AS count FROM "PortfolioMonthlySnapshots" WHERE "companyId" = $1`,
            [account.company.id]
        );
        return Number(result.rows[0]?.count ?? 0);
    }

    function pointOf(body: NetWorthHistory, month: string): Point {
        const point: Point | undefined = body.points.find((item: Point) => item.month === month);
        expect(point, month).toBeDefined();
        return point as Point;
    }

    it('lacuna no mês sem foto, entrada marcada no mês seguinte ao valor, e o ponto de hoje igual ao GET /net-worth', async () => {
        const owner: Account = await harness.signUp('history-gap');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        expect((await harness.call(owner.token, 'POST', '/positions', { assetId: assetIds['PETR4'], quantity: '100' })).status).toBe(201);
        await photo(owner, BEFORE, 400_000);
        await photo(owner, LAST, 410_000);
        const house: string = await create(owner, {
            kind: 'real_estate',
            valueMinor: 40_000_000,
            valueDate: `${PREVIOUS}-15`,
            name: 'Apartamento'
        });
        await create(owner, { kind: 'mortgage', valueMinor: 25_000_000, valueDate: `${BEFORE}-10` });
        const rebuildsBefore: number = publisher.ofType(REBUILD_REQUESTED).length;
        const photosBefore: number = await photoCount(owner);

        const body: NetWorthHistory = await history(viewer, '?months=12');
        const now: OverviewBody = (await harness.call<OverviewBody>(owner.token, 'GET', '/net-worth')).body;

        expect(body.baseCurrency).toBe('BRL');
        expect(body.points.map((point: Point) => point.month)).toEqual([BEFORE, PREVIOUS, LAST]);
        expect(pointOf(body, BEFORE)).toMatchObject({
            investmentsMinor: 400_000,
            assetsMinor: 0,
            debtsMinor: 0,
            netMinor: 400_000,
            added: []
        });
        expect(pointOf(body, PREVIOUS)).toMatchObject({
            investmentsMinor: null,
            netMinor: null,
            assetsMinor: 0,
            debtsMinor: 25_000_000,
            investmentsEstimated: false
        });
        expect(pointOf(body, PREVIOUS).added.map((change) => change.kind)).toEqual(['mortgage']);
        expect(pointOf(body, LAST)).toMatchObject({
            investmentsMinor: 410_000,
            assetsMinor: 40_000_000,
            debtsMinor: 25_000_000,
            netMinor: 410_000 + 40_000_000 - 25_000_000
        });
        expect(pointOf(body, LAST).added).toEqual([
            { itemId: house, kind: 'real_estate', side: 'asset', name: 'Apartamento', valueMinor: 40_000_000 }
        ]);
        expect(body.current).toMatchObject({
            asOf: TODAY,
            investmentsMinor: now.investments.valueMinor,
            assetsMinor: now.assetsMinor,
            debtsMinor: now.debtsMinor,
            netMinor: now.netMinor,
            added: [],
            ended: []
        });
        expect(now.netMinor).toBe(now.investments.valueMinor + 40_000_000 - 25_000_000);
        expect(await photoCount(owner)).toBe(photosBefore);
        expect(publisher.ofType(REBUILD_REQUESTED)).toHaveLength(rebuildsBefore);
    });

    it('foto em outra moeda é lacuna; item encerrado conta no mês e sai no seguinte', async () => {
        const owner: Account = await harness.signUp('history-currency');
        expect((await harness.call(owner.token, 'POST', '/positions', { assetId: assetIds['PETR4'], quantity: '10' })).status).toBe(201);
        await photo(owner, BEFORE, 100_000);
        await photo(owner, PREVIOUS, 20_000, 'USD');
        await photo(owner, LAST, 110_000);
        const car: string = await create(owner, { kind: 'vehicle', valueMinor: 6_000_000, valueDate: `${BEFORE}-01` });
        expect((await harness.call(owner.token, 'PATCH', `/net-worth/items/${car}`, { endedOn: `${PREVIOUS}-20` })).status).toBe(200);

        const body: NetWorthHistory = await history(owner);

        expect(pointOf(body, PREVIOUS)).toMatchObject({ investmentsMinor: null, netMinor: null, assetsMinor: 6_000_000, ended: [] });
        expect(pointOf(body, LAST)).toMatchObject({ assetsMinor: 0, netMinor: 110_000, added: [] });
        expect(pointOf(body, LAST).ended).toEqual([{ itemId: car, kind: 'vehicle', side: 'asset', name: null, valueMinor: 6_000_000 }]);
    });

    it('conta sem foto e sem investimento: item de hoje só no ponto de hoje; itens antigos com investimentos 0 em todos os pontos', async () => {
        const fresh: Account = await harness.signUp('history-fresh');
        const today: string = await create(fresh, { kind: 'fgts', valueMinor: 1_000_000 });
        const old: Account = await harness.signUp('history-no-investments');
        await create(old, { kind: 'fgts', valueMinor: 1_000_000, valueDate: `${BEFORE}-01` });
        await create(old, { kind: 'personal_loan', valueMinor: 300_000, valueDate: `${BEFORE}-01` });

        const first: NetWorthHistory = await history(fresh);
        const second: NetWorthHistory = await history(old);

        expect(first.points).toEqual([]);
        expect(first.current).toMatchObject({ investmentsMinor: 0, assetsMinor: 1_000_000, netMinor: 1_000_000, ended: [] });
        expect(first.current.added.map((change) => change.itemId)).toEqual([today]);
        expect(second.points.map((point: Point) => point.month)).toEqual([BEFORE, PREVIOUS, LAST]);
        expect(second.points.map((point: Point) => [point.investmentsMinor, point.netMinor])).toEqual([
            [0, 700_000],
            [0, 700_000],
            [0, 700_000]
        ]);
        expect(second.current.netMinor).toBe(700_000);
    });

    it('com moeda base USD converte os itens de cada mês pela cotação mais recente até o dia 1º', async () => {
        const owner: Account = await harness.signUp('history-usd');
        await harness.pg.query(
            `INSERT INTO "ExchangeRates" ("id","currency","date","brlPerUnit","source") VALUES ($1,'USD',$2,'5.00','bcb-ptax'),($3,'USD',$4,'4.00','bcb-ptax')
             ON CONFLICT DO NOTHING`,
            [crypto.randomUUID(), `${BEFORE}-28`, crypto.randomUUID(), `${PREVIOUS}-28`]
        );
        await create(owner, { kind: 'real_estate', valueMinor: 10_000_000, valueDate: `${BEFORE}-05` });
        expect((await harness.call(owner.token, 'PUT', '/allocation/settings', { baseCurrency: 'USD' })).status).toBe(200);

        const body: NetWorthHistory = await history(owner);

        expect(body.baseCurrency).toBe('USD');
        expect(body.points.map((point: Point) => [point.month, point.assetsMinor, point.missingRate])).toEqual([
            [PREVIOUS, 2_000_000, false],
            [LAST, 2_500_000, false]
        ]);
        expect(body.current.assetsMinor).toBe(Math.round(10_000_000 / 5.42));
    });

    it('months fora de 1 a 36 responde 422 e valor que não é número responde 400', async () => {
        const owner: Account = await harness.signUp('history-months');

        const tooMany = await harness.call<{ type: string; meta?: Record<string, unknown> }>(
            owner.token,
            'GET',
            '/net-worth/history?months=37'
        );
        const zero = await harness.call<{ type: string }>(owner.token, 'GET', '/net-worth/history?months=0');
        const text = await harness.call<{ type: string }>(owner.token, 'GET', '/net-worth/history?months=abc');
        const anonymous = await harness.call(null, 'GET', '/net-worth/history');

        expect([tooMany.status, tooMany.body.type, tooMany.body.meta]).toEqual([
            422,
            'net_worth.history_months_out_of_range',
            { months: 37, min: 1, max: 36 }
        ]);
        expect([zero.status, zero.body.type]).toEqual([422, 'net_worth.history_months_out_of_range']);
        expect([text.status, text.body.type]).toEqual([400, 'validation_failed']);
        expect(anonymous.status).toBe(401);
        expect((await history(owner, '?months=36')).points).toEqual([]);
    });
});

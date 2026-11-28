import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { POSITION_SEEDS, PositionSeed } from '../support/portfolio-fixtures';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset, seedQuote, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

interface HoldingBody {
    readonly assetId: string | null;
    readonly symbol: string;
    readonly unitPrice: string | null;
    readonly priceCurrency: string | null;
    readonly valueMinor: number;
    readonly valueSource: string;
    readonly priceDate: string | null;
    readonly missingQuote: boolean;
    readonly stale: boolean;
}

interface OverviewBody {
    readonly totalMinor: number;
    readonly quality: { readonly missingQuotes: number; readonly manualPrices: number; readonly manualValueMinor: number };
}

interface ManualPriceBody {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly stale: boolean;
    readonly conversion: {
        readonly fromPrice: string;
        readonly fromCurrency: string;
        readonly rate: string;
        readonly rateDate: string;
    } | null;
}

interface ProblemBody {
    readonly type: string;
}

interface ExportBody {
    readonly sections: { readonly 'manual-prices'?: readonly { readonly symbol: string | null; readonly price: string }[] };
}

const TODAY: string = DateUtil.todayInBrazil();

function seedOf(symbol: string): PositionSeed {
    return POSITION_SEEDS.find((seed: PositionSeed) => seed.symbol === symbol) as PositionSeed;
}

describe('manual prices', () => {
    let harness: AllocationHarness;
    let aapl: string;
    let btc: string;
    let voo: string;
    let tesouro: string;

    beforeAll(async () => {
        harness = await AllocationHarness.start('manual_prices', new CapturingPublisher());
        aapl = await seedAsset(harness, seedOf('AAPL'), true);
        btc = await seedAsset(harness, seedOf('BTC'), true);
        voo = await seedAsset(harness, seedOf('VOO'), true);
        tesouro = await seedAsset(harness, seedOf('TESOURO-SELIC-2029'), true);
        await seedUsdRate(harness);
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function addPosition(account: Account, assetId: string, quantity: string): Promise<void> {
        const response = await harness.call(account.token, 'POST', '/positions', { assetId, quantity });
        expect(response.status).toBe(201);
    }

    async function putPrice(
        account: Account,
        assetId: string,
        body: unknown
    ): Promise<{ status: number; body: ManualPriceBody & ProblemBody }> {
        return harness.call<ManualPriceBody & ProblemBody>(account.token, 'PUT', `/manual-prices/${assetId}`, body);
    }

    async function holdingOf(account: Account, assetId: string): Promise<HoldingBody> {
        const response = await harness.call<{ data: HoldingBody[] }>(account.token, 'GET', '/portfolio/holdings');
        expect(response.status).toBe(200);
        return response.body.data.find((item: HoldingBody) => item.assetId === assetId) as HoldingBody;
    }

    async function quoteRowsOf(assetId: string): Promise<number> {
        const result = await harness.pg.query<{ total: string }>('SELECT count(*) AS total FROM "AssetQuotes" WHERE "assetId" = $1', [
            assetId
        ]);
        return Number(result.rows[0]?.total ?? 0);
    }

    it('values a position without quote by the price entered by the account, only in that account, without a shared quote', async () => {
        const owner: Account = await harness.signUp('manual-owner');
        const other: Account = await harness.signUp('manual-other');
        await addPosition(owner, aapl, '10');
        await addPosition(other, aapl, '10');

        const saved = await putPrice(owner, aapl, { price: '200', currency: 'USD', priceDate: TODAY });

        expect(saved.status).toBe(200);
        expect(saved.body).toMatchObject({
            assetId: aapl,
            price: '200',
            currency: 'USD',
            priceDate: TODAY,
            stale: false,
            conversion: null
        });
        expect(await holdingOf(owner, aapl)).toMatchObject({
            valueSource: 'manual',
            missingQuote: false,
            priceDate: TODAY,
            unitPrice: '200',
            priceCurrency: 'USD',
            valueMinor: 1_084_000
        });
        expect(await holdingOf(other, aapl)).toMatchObject({ missingQuote: true, valueMinor: 0, valueSource: 'finnhub' });
        expect(await quoteRowsOf(aapl)).toBe(0);
        const overview = await harness.call<OverviewBody>(owner.token, 'GET', '/portfolio/overview');
        expect(overview.body.quality).toMatchObject({ missingQuotes: 0, manualPrices: 1, manualValueMinor: 1_084_000 });
        expect(overview.body.totalMinor).toBe(1_084_000);
    });

    it('converts a price in BRL for an asset in USD by the PTAX and replaces the previous price', async () => {
        const account: Account = await harness.signUp('manual-brl');
        await addPosition(account, btc, '0.5');
        await putPrice(account, btc, { price: '300000', currency: 'USD', priceDate: TODAY });

        const saved = await putPrice(account, btc, { price: '542000', currency: 'BRL', priceDate: TODAY });

        expect(saved.status).toBe(200);
        expect(saved.body).toMatchObject({
            price: '100000',
            currency: 'USD',
            conversion: { fromPrice: '542000', fromCurrency: 'BRL', rate: '5.42', rateDate: TODAY }
        });
        expect(await holdingOf(account, btc)).toMatchObject({ valueSource: 'manual', unitPrice: '100000', valueMinor: 27_100_000 });
        const listed = await harness.call<{ data: ManualPriceBody[] }>(account.token, 'GET', '/manual-prices');
        expect(listed.body.data).toHaveLength(1);
    });

    it('lets a fresh provider quote win and a newer entered price win over a stale quote', async () => {
        const account: Account = await harness.signUp('manual-race');
        await addPosition(account, voo, '2');
        await putPrice(account, voo, { price: '500', currency: 'USD', priceDate: addDays(TODAY, -1) });

        await seedQuote(harness, voo, '545', 'USD', 'finnhub', TODAY);
        expect(await holdingOf(account, voo)).toMatchObject({ valueSource: 'finnhub', unitPrice: '545', stale: false });

        await seedQuote(harness, voo, '545', 'USD', 'finnhub', addDays(TODAY, -20));
        expect(await holdingOf(account, voo)).toMatchObject({ valueSource: 'manual', unitPrice: '500', priceDate: addDays(TODAY, -1) });

        await harness.pg.query('DELETE FROM "AssetQuotes" WHERE "assetId" = $1', [voo]);
    });

    it('marks an entered crypto price stale after 7 days and a US price only after 30', async () => {
        const account: Account = await harness.signUp('manual-stale');
        await addPosition(account, btc, '1');
        await addPosition(account, aapl, '1');
        const eightDaysAgo: string = addDays(TODAY, -8);

        await putPrice(account, btc, { price: '60000', currency: 'USD', priceDate: eightDaysAgo });
        await putPrice(account, aapl, { price: '200', currency: 'USD', priceDate: eightDaysAgo });

        expect(await holdingOf(account, btc)).toMatchObject({ valueSource: 'manual', stale: true });
        expect(await holdingOf(account, aapl)).toMatchObject({ valueSource: 'manual', stale: false });
    });

    it('refuses a viewer, a future or too old date and an asset of Tesouro', async () => {
        const owner: Account = await harness.signUp('manual-refuse');
        const viewer: Account = await asRole(harness, owner, 'viewer');

        expect((await putPrice(viewer, aapl, { price: '1', currency: 'USD', priceDate: TODAY })).status).toBe(403);
        expect((await harness.call(viewer.token, 'DELETE', `/manual-prices/${aapl}`)).status).toBe(403);
        expect((await putPrice(owner, aapl, { price: '1', currency: 'USD', priceDate: addDays(TODAY, 1) })).status).toBe(400);
        expect((await putPrice(owner, aapl, { price: '1', currency: 'USD', priceDate: addDays(TODAY, -366) })).status).toBe(400);
        const tesouroRefused = await putPrice(owner, tesouro, { price: '1', currency: 'BRL', priceDate: TODAY });
        expect(tesouroRefused.status).toBe(422);
        expect(tesouroRefused.body.type).toBe('manual-price.market_not_supported');
    });

    it('removes the price and the asset goes back to no quote', async () => {
        const account: Account = await harness.signUp('manual-remove');
        await addPosition(account, aapl, '3');
        await putPrice(account, aapl, { price: '200', currency: 'USD', priceDate: TODAY });

        const removed = await harness.call(account.token, 'DELETE', `/manual-prices/${aapl}`);

        expect(removed.status).toBe(204);
        expect(await holdingOf(account, aapl)).toMatchObject({ missingQuote: true, valueMinor: 0 });
        expect((await harness.call(account.token, 'DELETE', `/manual-prices/${aapl}`)).status).toBe(204);
        await putPrice(account, aapl, { price: '210', currency: 'USD', priceDate: TODAY });
        expect(await holdingOf(account, aapl)).toMatchObject({ valueSource: 'manual', unitPrice: '210' });
    });

    it('exports the prices of the account and deleting the account deletes them', async () => {
        const account: Account = await harness.signUp('manual-export');
        await addPosition(account, aapl, '1');
        await putPrice(account, aapl, { price: '200', currency: 'USD', priceDate: TODAY });

        const exported = await harness.call<ExportBody>(account.token, 'GET', '/account/export');

        expect(exported.body.sections['manual-prices']).toEqual([expect.objectContaining({ symbol: 'AAPL', price: '200' })]);
        await harness.pg.query('DELETE FROM "Companies" WHERE "id" = $1', [account.company.id]);
        const left = await harness.pg.query<{ total: string }>('SELECT count(*) AS total FROM "ManualPrices" WHERE "companyId" = $1', [
            account.company.id
        ]);
        expect(Number(left.rows[0]?.total)).toBe(0);
    });
});

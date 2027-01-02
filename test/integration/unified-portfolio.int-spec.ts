import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IndexSyncApplication } from '../../src/modules/fixed-income/application/index-sync.application';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import {
    BalanceRemoval,
    BalanceUndoResult,
    BalanceWrite,
    GroupTotalWrite,
    InvestmentBalance
} from '../../src/modules/investment-balances/services/investment-balances.service';
import { OperationInput, PositionOperationsService } from '../../src/modules/positions/services/position-operations.service';
import { UnifiedPortfolioResponse } from '../../src/modules/unified-portfolio/validation/unified-portfolio.schemas';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset, seedQuote, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

process.env['FIXED_INCOME_INDEX_DRIVER'] = 'mock';

const TODAY: string = DateUtil.todayInBrazil();
const BALANCES_PATH: string = '/investment-balances';
const UNIFIED_PATH: string = '/portfolio/unified';

interface CreatedPosition {
    readonly id: string;
}

interface CreatedTitle {
    readonly id: string;
    readonly valuation: { readonly valueMinor: number };
}

interface OverviewSnapshot {
    readonly totalMinor: number;
    readonly classes: ReadonlyArray<{ readonly systemKey: string | null; readonly valueMinor: number; readonly shareBps: number }>;
}

interface HoldingsSnapshot {
    readonly data: ReadonlyArray<{ readonly id: string; readonly valueMinor: number }>;
}

interface EvolutionSnapshot {
    readonly status: string;
    readonly points: ReadonlyArray<{ readonly date: string; readonly totalMinor: number }>;
    readonly period: { readonly startMinor: number; readonly endMinor: number } | null;
}

describe('unified portfolio', () => {
    let harness: AllocationHarness;
    let itubId: string;
    let imabId: string;
    let selicId: string;
    let preId: string;
    let fiiId: string;
    let vooId: string;
    let noQuoteId: string;

    beforeAll(async () => {
        harness = await AllocationHarness.start('unified_portfolio', new CapturingPublisher());
        const sync: IndexSyncApplication = harness.app.get(IndexSyncApplication, { strict: false });
        const from: string = addDays(TODAY, -400);
        await sync.syncWindow({ series: 'cdi_daily', from, to: TODAY });
        await sync.syncWindow({ series: 'ipca_monthly', from, to: TODAY });
        await seedUsdRate(harness, '5.42');

        itubId = await seedAsset(
            harness,
            {
                symbol: 'ITUB4',
                classKey: 'acoes_br',
                market: 'B3',
                typeGroup: 'acoes_br',
                currency: 'BRL',
                quantity: '1000',
                price: '28',
                provider: 'brapi'
            },
            false
        );
        imabId = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "Assets" (
                "id","market","externalId","symbol","name","kind","typeGroup",
                "suggestedClassKey","currency","quotesProvider","quantityDecimals","dollarExposure"
             )
             VALUES ($1,'B3','IMAB11','IMAB11','It Now IMA-B','etf','acoes_br','rf_ipca','BRL','brapi',0,false)`,
            [imabId]
        );
        await seedQuote(harness, imabId, '80', 'BRL', 'brapi', TODAY);

        selicId = await seedAsset(
            harness,
            {
                symbol: 'TESOURO-SELIC-2029',
                classKey: 'rf_pos',
                market: 'TESOURO',
                typeGroup: 'tesouro',
                currency: 'BRL',
                quantity: '1',
                price: '10000',
                provider: 'tesouro'
            },
            false
        );
        preId = await seedAsset(
            harness,
            {
                symbol: 'TESOURO-PRE-2027',
                classKey: 'rf_pre',
                market: 'TESOURO',
                typeGroup: 'tesouro',
                currency: 'BRL',
                quantity: '10',
                price: '800',
                provider: 'tesouro'
            },
            false
        );
        fiiId = await seedAsset(
            harness,
            {
                symbol: 'HGLG11',
                classKey: 'fii',
                market: 'B3',
                typeGroup: 'fii',
                currency: 'BRL',
                quantity: '40',
                price: '155',
                provider: 'brapi'
            },
            false
        );
        vooId = await seedAsset(
            harness,
            {
                symbol: 'VOO',
                classKey: 'acoes_eua',
                market: 'US',
                typeGroup: 'acoes_eua',
                currency: 'USD',
                quantity: '4',
                price: '500',
                dollarExposure: true,
                provider: 'finnhub'
            },
            false
        );
        noQuoteId = await seedAsset(
            harness,
            {
                symbol: 'NOQU3',
                classKey: 'acoes_br',
                market: 'B3',
                typeGroup: 'acoes_br',
                currency: 'BRL',
                quantity: '10',
                price: '25',
                provider: 'brapi'
            },
            true
        );
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function unified(account: Account): Promise<UnifiedPortfolioResponse> {
        const result = await harness.call<UnifiedPortfolioResponse>(account.token, 'GET', UNIFIED_PATH);
        expect(result.status).toBe(200);
        return result.body;
    }

    async function addPosition(account: Account, assetId: string, quantity: string): Promise<string> {
        const result = await harness.call<CreatedPosition>(account.token, 'POST', '/positions', { assetId, quantity });
        expect(result.status).toBe(201);
        return result.body.id;
    }

    async function addTitle(
        account: Account,
        name: string,
        appliedMinor: number,
        dates: { readonly appliedAt?: string; readonly maturityDate?: string } = {}
    ): Promise<CreatedTitle> {
        const result = await harness.call<CreatedTitle>(account.token, 'POST', '/fixed-income/titles', {
            kind: 'cdb',
            name,
            indexer: 'cdi_percent',
            rateBps: 10000,
            appliedMinor,
            appliedAt: dates.appliedAt ?? addDays(TODAY, -180),
            maturityDate: dates.maturityDate ?? addDays(TODAY, 365)
        });
        expect(result.status).toBe(201);
        return result.body;
    }

    async function applyOperations(account: Account, label: string, ops: readonly OperationInput[]): Promise<void> {
        const operations = harness.app.get(PositionOperationsService, { strict: false });
        await harness.inCompany(account.company.id, async () => {
            const created = await operations.createImport({
                createdBy: account.user.id,
                source: 'b3',
                fileSha256: label,
                fileName: `/tmp/${label}.pdf`,
                noteNumbers: ['1']
            });
            await operations.apply(created.id, null, ops);
        });
    }

    function tradeOp(assetId: string, kind: 'buy' | 'sell', quantity: string, tradeDate: string, lineNumber: number): OperationInput {
        return {
            assetId,
            kind,
            incomeKind: null,
            direction: null,
            tradeDate,
            settlementDate: null,
            lineNumber,
            quantity,
            unitPrice: '28',
            grossMinor: 0,
            feesMinor: 0,
            withheldTaxMinor: null,
            currency: 'BRL',
            fxRate: null,
            grossBrlMinor: null,
            dayTrade: false,
            historyOnly: false,
            sourceRef: `${assetId}:${kind}:${quantity}:${String(lineNumber)}`
        };
    }

    it('replaces a R$ 28k position with R$ 30k (not R$ 58k), keeps undo on repeat and restores R$ 28k on undo or delete', async () => {
        const owner = await harness.signUp('unified-override-pos');
        const positionId = await addPosition(owner, itubId, '1000');

        const before = await unified(owner);
        expect(before.totalMinor).toBe(2_800_000);

        const first = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: positionId }
        });
        const repeat = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: positionId }
        });
        expect(first.status).toBe(201);
        expect(repeat.status).toBe(201);
        expect(first.body.balance.group).toBe('stocks');
        expect(first.body.balance.replaces).toEqual({ kind: 'position', id: positionId });
        expect(repeat.body.undo).toEqual(first.body.undo);

        const overridden = await unified(owner);
        expect(overridden.totalMinor).toBe(3_000_000);
        const stocks = overridden.groups.find((group) => group.group === 'stocks')!;
        expect(stocks.valueMinor).toBe(3_000_000);
        expect(stocks.items).toHaveLength(1);
        expect(stocks.items[0]).toMatchObject({
            kind: 'balance',
            id: first.body.balance.id,
            symbol: 'ITUB4',
            valueMinor: 3_000_000
        });
        expect(stocks.replacedItems).toEqual([
            expect.objectContaining({
                kind: 'position',
                id: positionId,
                symbol: 'ITUB4',
                valueMinor: 2_800_000,
                replacedBy: 'item_balance',
                replacedByBalanceId: first.body.balance.id
            })
        ]);

        const undone = await harness.call(owner.token, 'POST', `${BALANCES_PATH}/undo`, repeat.body.undo);
        expect(undone.status).toBe(200);
        const afterUndo = await unified(owner);
        expect(afterUndo.totalMinor).toBe(2_800_000);
        expect(afterUndo.groups.find((group) => group.group === 'stocks')?.replacedItems).toEqual([]);

        const recreated = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_100_000,
            replaces: { kind: 'position', id: positionId }
        });
        expect(recreated.status).toBe(201);
        expect((await unified(owner)).totalMinor).toBe(3_100_000);

        const deleted = await harness.call(owner.token, 'DELETE', `${BALANCES_PATH}/${recreated.body.balance.id}`);
        expect(deleted.status).toBe(200);
        expect((await unified(owner)).totalMinor).toBe(2_800_000);
    });

    it('replaces a fixed-income title once and restores it when the override balance is removed', async () => {
        const owner = await harness.signUp('unified-override-title');
        const title = await addTitle(owner, 'CDB Principal', 1_000_000);

        expect((await unified(owner)).totalMinor).toBe(title.valuation.valueMinor);

        const override = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 1_500_000,
            replaces: { kind: 'fixed_income', id: title.id }
        });
        expect(override.status).toBe(201);
        expect(override.body.balance.group).toBe('fixed_income');
        expect((await unified(owner)).totalMinor).toBe(1_500_000);

        const removed = await harness.call(owner.token, 'DELETE', `${BALANCES_PATH}/${override.body.balance.id}`);
        expect(removed.status).toBe(200);
        expect((await unified(owner)).totalMinor).toBe(title.valuation.valueMinor);
    });

    it('groups all three fixed-income classes and a fixed-income ETF into fixed_income and replaces all on group total', async () => {
        const owner = await harness.signUp('unified-rf-group-total');
        const selicPos = await addPosition(owner, selicId, '1');
        const prePos = await addPosition(owner, preId, '10');
        const imabPos = await addPosition(owner, imabId, '100');
        const title = await addTitle(owner, 'CDB Banco', 500_000);
        const manual = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            group: 'fixed_income',
            name: 'Poupanca',
            valueMinor: 200_000
        });
        expect(manual.status).toBe(201);

        const before = await unified(owner);
        const rfBefore = before.groups.find((group) => group.group === 'fixed_income')!;
        const stocksBefore = before.groups.find((group) => group.group === 'stocks')!;
        const expectedBefore = 1_000_000 + 800_000 + 800_000 + title.valuation.valueMinor + 200_000;
        expect(stocksBefore.items).toEqual([]);
        expect(rfBefore.valueMinor).toBe(expectedBefore);
        expect(rfBefore.items.map((item) => item.id).sort()).toEqual([selicPos, prePos, imabPos, title.id, manual.body.balance.id].sort());

        const total = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'fixed_income',
            valueMinor: 4_000_000
        });
        expect(total.status).toBe(200);
        expect(total.body.replacedItems.map((item) => item.id).sort()).toEqual(
            [selicPos, prePos, imabPos, title.id, manual.body.balance.id].sort()
        );

        const blockedOverride = await harness.call<{ type: string }>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 900_000,
            replaces: { kind: 'position', id: imabPos }
        });
        expect(blockedOverride.status).toBe(422);
        expect(blockedOverride.body.type).toBe('investment_balances.group_total_active');

        const afterTotal = await unified(owner);
        const rfAfter = afterTotal.groups.find((group) => group.group === 'fixed_income')!;
        expect(afterTotal.totalMinor).toBe(4_000_000);
        expect(rfAfter.hasGroupTotal).toBe(true);
        expect(rfAfter.items).toHaveLength(1);
        expect(rfAfter.replacedItems.map((item) => item.id).sort()).toEqual([selicPos, prePos, imabPos, title.id].sort());

        const undone = await harness.call(owner.token, 'POST', `${BALANCES_PATH}/undo`, total.body.undo);
        expect(undone.status).toBe(200);
        const restored = await unified(owner);
        expect(restored.totalMinor).toBe(expectedBefore);
        expect(restored.groups.find((group) => group.group === 'fixed_income')?.hasGroupTotal).toBe(false);
    });

    it('sums the prototype portfolio to R$ 62.400,00 in BRL even when baseCurrency is USD and excludes net worth items', async () => {
        const owner = await harness.signUp('unified-prototype-62400');
        await addPosition(owner, imabId, '100');
        const title = await addTitle(owner, 'CDB Prototipo', 1_000_000);
        const rfRemainder = 3_120_000 - 800_000 - title.valuation.valueMinor;
        await harness.call(owner.token, 'POST', BALANCES_PATH, { group: 'fixed_income', name: 'Tesouro', valueMinor: rfRemainder });
        await addPosition(owner, itubId, '357');
        await harness.call(owner.token, 'POST', BALANCES_PATH, { group: 'stocks', name: 'Resto', valueMinor: 400 });
        await addPosition(owner, fiiId, '40');
        await addPosition(owner, vooId, '4');
        await harness.call(owner.token, 'POST', BALANCES_PATH, { group: 'crypto', name: 'Bitcoin', valueMinor: 416_000 });

        for (const kind of ['fgts', 'pension_pgbl', 'pension_vgbl', 'real_estate', 'mortgage']) {
            const nw = await harness.call(owner.token, 'POST', '/net-worth/items', { kind, valueMinor: 5_000_000 });
            expect(nw.status).toBe(201);
        }
        const usdBase = await harness.call(owner.token, 'PUT', '/allocation/settings', { baseCurrency: 'USD' });
        expect(usdBase.status).toBe(200);

        const body = await unified(owner);

        expect(body.currency).toBe('BRL');
        expect(body.totalMinor).toBe(6_240_000);
        expect(body.groups.map((group) => [group.group, group.valueMinor])).toEqual([
            ['fixed_income', 3_120_000],
            ['stocks', 1_000_000],
            ['real_estate_funds', 620_000],
            ['international', 1_084_000],
            ['crypto', 416_000]
        ]);
        expect(body.groups.reduce((sum, group) => sum + group.shareBps, 0)).toBe(10000);
    });

    it('uses manual price with date when quote is absent and switches to daily quote when available', async () => {
        const owner = await harness.signUp('unified-manual-price');
        await addPosition(owner, noQuoteId, '10');

        const missing = await unified(owner);
        expect(missing.totalMinor).toBe(0);
        expect(missing.quality.missingQuotes).toBe(1);

        const manualDate = addDays(TODAY, -2);
        const savedManual = await harness.call(owner.token, 'PUT', `/manual-prices/${noQuoteId}`, {
            price: '25.50',
            currency: 'BRL',
            priceDate: manualDate
        });
        expect(savedManual.status).toBe(200);

        const withManual = await unified(owner);
        expect(withManual.totalMinor).toBe(25_500);
        expect(withManual.quality.missingQuotes).toBe(0);
        expect(withManual.groups.find((group) => group.group === 'stocks')?.items[0]).toMatchObject({
            symbol: 'NOQU3',
            valueMinor: 25_500,
            valueDate: manualDate,
            valueSource: 'manual_price'
        });

        await seedQuote(harness, noQuoteId, '31', 'BRL', 'brapi', TODAY);
        const withQuote = await unified(owner);
        expect(withQuote.totalMinor).toBe(31_000);
        expect(withQuote.groups.find((group) => group.group === 'stocks')?.items[0]).toMatchObject({
            symbol: 'NOQU3',
            valueMinor: 31_000,
            valueDate: TODAY,
            valueSource: 'quote'
        });
    });

    it('keeps /portfolio/overview, /portfolio/holdings and /portfolio/evolution identical after balance writes and overrides', async () => {
        const owner = await harness.signUp('unified-regression');
        const itubPos = await addPosition(owner, itubId, '1000');
        await addPosition(owner, vooId, '4');
        const title = await addTitle(owner, 'CDB Regressao', 1_000_000);

        const overviewBefore = await harness.call<OverviewSnapshot>(owner.token, 'GET', '/portfolio/overview');
        const holdingsBefore = await harness.call<HoldingsSnapshot>(owner.token, 'GET', '/portfolio/holdings');
        const evolutionBefore = await harness.call<EvolutionSnapshot>(owner.token, 'GET', '/portfolio/evolution');

        await harness.call(owner.token, 'POST', BALANCES_PATH, { group: 'crypto', name: 'ETH', valueMinor: 500_000 });
        await harness.call(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_500_000,
            replaces: { kind: 'position', id: itubPos }
        });
        await harness.call(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 1_900_000,
            replaces: { kind: 'fixed_income', id: title.id }
        });
        await harness.call(owner.token, 'PUT', `${BALANCES_PATH}/total`, { group: 'international', valueMinor: 2_000_000 });

        const overviewAfter = await harness.call<OverviewSnapshot>(owner.token, 'GET', '/portfolio/overview');
        const holdingsAfter = await harness.call<HoldingsSnapshot>(owner.token, 'GET', '/portfolio/holdings');
        const evolutionAfter = await harness.call<EvolutionSnapshot>(owner.token, 'GET', '/portfolio/evolution');

        expect(overviewBefore.status).toBe(200);
        expect(holdingsBefore.status).toBe(200);
        expect(evolutionBefore.status).toBe(200);
        expect(overviewBefore.body.totalMinor).toBeGreaterThan(0);
        expect(evolutionBefore.body.points.at(-1)?.totalMinor).toBe(overviewBefore.body.totalMinor);
        expect(overviewAfter.body).toEqual(overviewBefore.body);
        expect(holdingsAfter.body).toEqual(holdingsBefore.body);
        expect(evolutionAfter.body.points).toEqual(evolutionBefore.body.points);
        expect(evolutionAfter.body.period).toEqual(evolutionBefore.body.period);
    });

    it('requires authentication, allows viewer reads, validates group mismatch and isolates tenants', async () => {
        const owner = await harness.signUp('unified-tenant-a');
        const viewer = await asRole(harness, owner, 'viewer');
        const other = await harness.signUp('unified-tenant-b');
        const ownerImab = await addPosition(owner, imabId, '10');
        await addPosition(other, itubId, '100');

        expect((await harness.call(null, 'GET', UNIFIED_PATH)).status).toBe(401);
        const viewerRead = await unified(viewer);
        expect(viewerRead.totalMinor).toBe(80_000);
        expect((await unified(other)).totalMinor).toBe(280_000);

        const crossTenant = await harness.call<{ type: string }>(other.token, 'POST', BALANCES_PATH, {
            valueMinor: 90_000,
            replaces: { kind: 'position', id: ownerImab }
        });
        expect(crossTenant.status).toBe(404);
        expect(crossTenant.body.type).toBe('investment_balances.target_not_found');

        const wrongGroup = await harness.call<{ type: string }>(owner.token, 'POST', BALANCES_PATH, {
            group: 'stocks',
            valueMinor: 90_000,
            replaces: { kind: 'position', id: ownerImab }
        });
        expect(wrongGroup.status).toBe(422);
        expect(wrongGroup.body.type).toBe('investment_balances.target_group_mismatch');
    });

    it('retires a position override when quantity is zeroed and does not revive it on rebuy of the same row', async () => {
        const owner = await harness.signUp('unified-zero-rebuy');
        const positionId = await addPosition(owner, itubId, '1000');

        const override = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: positionId }
        });
        expect(override.status).toBe(201);
        expect((await unified(owner)).totalMinor).toBe(3_000_000);

        const zeroed = await harness.call(owner.token, 'PATCH', `/positions/${positionId}`, { quantity: '0' });
        expect(zeroed.status).toBe(200);

        const afterZero = await unified(owner);
        expect(afterZero.empty).toBe(true);
        expect(afterZero.totalMinor).toBe(0);
        expect(afterZero.groups.find((group) => group.group === 'stocks')?.items).toEqual([]);
        expect(afterZero.groups.find((group) => group.group === 'stocks')?.replacedItems).toEqual([]);

        const listed = await harness.call<InvestmentBalance[]>(owner.token, 'GET', BALANCES_PATH);
        expect(listed.status).toBe(200);
        expect(listed.body).toEqual([]);

        const undoStale = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, override.body.undo);
        expect(undoStale.status).toBe(200);
        expect(undoStale.body).toEqual({ revertedIds: [], skippedIds: [override.body.balance.id] });

        const total = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 100_000
        });
        expect(total.status).toBe(200);
        expect(total.body.replacedItems).toEqual([]);
        const undoTotal = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, total.body.undo);
        expect(undoTotal.status).toBe(200);
        expect(undoTotal.body).toEqual({ revertedIds: [total.body.balance.id], skippedIds: [] });

        const rebought = await harness.call<CreatedPosition>(owner.token, 'POST', '/positions/buys', {
            assetId: itubId,
            positionId,
            tradeDate: TODAY,
            quantity: '500',
            unitPrice: '28'
        });
        expect(rebought.status).toBe(201);
        expect(rebought.body.id).toBe(positionId);

        const afterRebuy = await unified(owner);
        expect(afterRebuy.totalMinor).toBe(1_400_000);
        const stocks = afterRebuy.groups.find((group) => group.group === 'stocks')!;
        expect(stocks.items).toHaveLength(1);
        expect(stocks.items[0]).toMatchObject({ kind: 'position', id: positionId, valueMinor: 1_400_000 });
        expect(stocks.replacedItems).toEqual([]);

        const freshOverride = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 1_500_000,
            replaces: { kind: 'position', id: positionId }
        });
        expect(freshOverride.status).toBe(201);
        expect((await unified(owner)).totalMinor).toBe(1_500_000);
    });

    it('retires a position override when deleted or sold via import and never revives it on rebuy', async () => {
        const owner = await harness.signUp('unified-delete-rebuy');
        const positionId = await addPosition(owner, itubId, '1000');

        const override = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: positionId }
        });
        expect(override.status).toBe(201);

        const deleted = await harness.call(owner.token, 'DELETE', `/positions/${positionId}`);
        expect(deleted.status).toBe(204);

        const afterDelete = await unified(owner);
        expect(afterDelete.empty).toBe(true);
        expect(afterDelete.totalMinor).toBe(0);
        expect(afterDelete.groups.find((group) => group.group === 'stocks')?.items).toEqual([]);

        const undoStale = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, override.body.undo);
        expect(undoStale.status).toBe(200);
        expect(undoStale.body).toEqual({ revertedIds: [], skippedIds: [override.body.balance.id] });

        const total = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 100_000
        });
        expect(total.status).toBe(200);
        expect(total.body.replacedItems).toEqual([]);
        await harness.call(owner.token, 'POST', `${BALANCES_PATH}/undo`, total.body.undo);

        const reboughtId = await addPosition(owner, itubId, '500');
        expect(reboughtId).not.toBe(positionId);
        const afterRebuy = await unified(owner);
        expect(afterRebuy.totalMinor).toBe(1_400_000);
        expect(afterRebuy.groups.find((group) => group.group === 'stocks')?.items).toEqual([
            expect.objectContaining({ kind: 'position', id: reboughtId, valueMinor: 1_400_000 })
        ]);

        const importer = await harness.signUp('unified-import-sell-rebuy');
        const importedPosId = await addPosition(importer, itubId, '1000');
        const importedOverride = await harness.call<BalanceWrite>(importer.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: importedPosId }
        });
        expect(importedOverride.status).toBe(201);

        await applyOperations(importer, 'full-sell-only', [tradeOp(itubId, 'sell', '1000', addDays(TODAY, -3), 1)]);
        expect((await unified(importer)).totalMinor).toBe(0);

        const secondPosId = await addPosition(importer, itubId, '1000');
        const secondOverride = await harness.call<BalanceWrite>(importer.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: secondPosId }
        });
        expect(secondOverride.status).toBe(201);

        await applyOperations(importer, 'sell-then-rebuy', [
            tradeOp(itubId, 'sell', '1000', addDays(TODAY, -2), 1),
            tradeOp(itubId, 'buy', '500', addDays(TODAY, -1), 2)
        ]);
        const afterBatch = await unified(importer);
        expect(afterBatch.totalMinor).toBe(1_400_000);
        expect(afterBatch.groups.find((group) => group.group === 'stocks')?.items).toEqual([
            expect.objectContaining({ kind: 'position', id: secondPosId, valueMinor: 1_400_000 })
        ]);
    });

    it('matches snapshot for matured titles, retires override on title redeem and keeps undo safe after holding exit', async () => {
        const owner = await harness.signUp('unified-matured-and-undo-safe');
        const matured = await addTitle(owner, 'CDB Vencido', 1_000_000, {
            appliedAt: addDays(TODAY, -200),
            maturityDate: addDays(TODAY, -5)
        });

        const overview = await harness.call<OverviewSnapshot>(owner.token, 'GET', '/portfolio/overview');
        expect(overview.status).toBe(200);
        const beforeOverride = await unified(owner);
        expect(beforeOverride.totalMinor).toBe(overview.body.totalMinor);
        expect(beforeOverride.groups.find((group) => group.group === 'fixed_income')?.items[0]).toMatchObject({
            kind: 'fixed_income',
            id: matured.id,
            matured: true,
            valueMinor: overview.body.totalMinor
        });

        const titleOverride = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 1_200_000,
            replaces: { kind: 'fixed_income', id: matured.id }
        });
        expect(titleOverride.status).toBe(201);
        expect((await unified(owner)).totalMinor).toBe(1_200_000);

        const redeemed = await harness.call(owner.token, 'DELETE', `/fixed-income/titles/${matured.id}`);
        expect(redeemed.status).toBe(204);
        const afterRedeem = await unified(owner);
        expect(afterRedeem.empty).toBe(true);
        expect(afterRedeem.totalMinor).toBe(0);

        const undoTitle = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, titleOverride.body.undo);
        expect(undoTitle.status).toBe(200);
        expect(undoTitle.body).toEqual({ revertedIds: [], skippedIds: [titleOverride.body.balance.id] });

        const rfTotal = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'fixed_income',
            valueMinor: 500_000
        });
        expect(rfTotal.status).toBe(200);
        expect(rfTotal.body.replacedItems).toEqual([]);
        await harness.call(owner.token, 'POST', `${BALANCES_PATH}/undo`, rfTotal.body.undo);

        const free = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            group: 'stocks',
            name: 'Carteira manual',
            valueMinor: 500_000
        });
        const posId = await addPosition(owner, itubId, '1000');
        const posOverride = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: posId }
        });
        const groupTotal = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 4_000_000
        });
        expect(groupTotal.status).toBe(200);
        expect(groupTotal.body.replacedItems.map((item) => item.id).sort()).toEqual(
            [free.body.balance.id, posOverride.body.balance.id].sort()
        );

        expect((await harness.call(owner.token, 'DELETE', `/positions/${posId}`)).status).toBe(204);

        const undoGroupTotal = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, groupTotal.body.undo);
        expect(undoGroupTotal.status).toBe(200);
        expect(undoGroupTotal.body.revertedIds.sort()).toEqual([groupTotal.body.balance.id, free.body.balance.id].sort());
        expect(undoGroupTotal.body.skippedIds).toEqual([posOverride.body.balance.id]);
        expect((await unified(owner)).totalMinor).toBe(500_000);

        const pos2 = await addPosition(owner, itubId, '1000');
        const posOverride2 = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: pos2 }
        });
        const removedOverride = await harness.call<BalanceRemoval>(
            owner.token,
            'DELETE',
            `${BALANCES_PATH}/${posOverride2.body.balance.id}`
        );
        expect(removedOverride.status).toBe(200);

        expect((await harness.call(owner.token, 'PATCH', `/positions/${pos2}`, { quantity: '0' })).status).toBe(200);
        const rebought2 = await harness.call<CreatedPosition>(owner.token, 'POST', '/positions/buys', {
            assetId: itubId,
            positionId: pos2,
            tradeDate: TODAY,
            quantity: '500',
            unitPrice: '28'
        });
        expect(rebought2.status).toBe(201);

        const undoRemoved = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, removedOverride.body.undo);
        expect(undoRemoved.status).toBe(200);
        expect(undoRemoved.body).toEqual({ revertedIds: [], skippedIds: [posOverride2.body.balance.id] });
        expect((await unified(owner)).totalMinor).toBe(1_900_000);
    });
});

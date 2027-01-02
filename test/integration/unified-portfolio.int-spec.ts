import { Workbook } from 'exceljs';
import JSZip from 'jszip';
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
    let publisher: CapturingPublisher;
    let itubId: string;
    let imabId: string;
    let selicId: string;
    let preId: string;
    let fiiId: string;
    let vooId: string;
    let noQuoteId: string;
    let alwaysMissingQuoteId: string;

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('unified_portfolio', publisher);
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
        alwaysMissingQuoteId = await seedAsset(
            harness,
            {
                symbol: 'NOQU4',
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

    async function applyOperations(account: Account, label: string, ops: readonly OperationInput[]): Promise<string> {
        const operations = harness.app.get(PositionOperationsService, { strict: false });
        return harness.inCompany(account.company.id, async () => {
            const created = await operations.createImport({
                createdBy: account.user.id,
                source: 'b3',
                fileSha256: label,
                fileName: `/tmp/${label}.pdf`,
                noteNumbers: ['1']
            });
            await operations.apply(created.id, null, ops);
            return created.id;
        });
    }

    async function undoImport(account: Account, importId: string): Promise<void> {
        const operations = harness.app.get(PositionOperationsService, { strict: false });
        await harness.inCompany(account.company.id, async () => {
            await operations.undo(importId);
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

    it('ignores a position override when quantity is zeroed and does not revive it on rebuy of the same row', async () => {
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

        const undoFresh = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, freshOverride.body.undo);
        expect(undoFresh.status).toBe(200);
        expect((await unified(owner)).totalMinor).toBe(1_400_000);
    });

    it('ignores a position override when deleted or sold via import and never revives it on rebuy', async () => {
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

    it('matches snapshot for matured titles, invalidates override on title edit or redeem and keeps undo safe', async () => {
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

        const renamed = await harness.call(owner.token, 'PATCH', `/fixed-income/titles/${matured.id}`, { name: 'CDB Renomeado' });
        expect(renamed.status).toBe(200);
        expect((await unified(owner)).totalMinor).toBe(1_200_000);

        const editedApplied = await harness.call<CreatedTitle>(owner.token, 'PATCH', `/fixed-income/titles/${matured.id}`, {
            appliedMinor: 2_000_000
        });
        expect(editedApplied.status).toBe(200);
        expect((await unified(owner)).totalMinor).toBe(editedApplied.body.valuation.valueMinor);

        const refreshedOverride = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 2_300_000,
            replaces: { kind: 'fixed_income', id: matured.id }
        });
        expect(refreshedOverride.status).toBe(201);
        expect((await unified(owner)).totalMinor).toBe(2_300_000);

        const redeemed = await harness.call(owner.token, 'DELETE', `/fixed-income/titles/${matured.id}`);
        expect(redeemed.status).toBe(204);
        const afterRedeem = await unified(owner);
        expect(afterRedeem.empty).toBe(true);
        expect(afterRedeem.totalMinor).toBe(0);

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
        expect((await unified(owner)).totalMinor).toBe(500_000);
        expect((await harness.call<InvestmentBalance[]>(owner.token, 'GET', BALANCES_PATH)).body).toEqual([free.body.balance]);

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
        expect((await unified(owner)).totalMinor).toBe(1_900_000);
    });

    it('invalidates position override on buy more, partial sell, import undo and holder departure', async () => {
        const buyer = await harness.signUp('unified-buy-more');
        const buyerPosId = await addPosition(buyer, itubId, '1000');
        await harness.call(buyer.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: buyerPosId }
        });
        const buyMore = await harness.call(buyer.token, 'POST', '/positions/buys', {
            assetId: itubId,
            positionId: buyerPosId,
            tradeDate: TODAY,
            quantity: '500',
            unitPrice: '28'
        });
        expect(buyMore.status).toBe(201);
        expect((await unified(buyer)).totalMinor).toBe(4_200_000);

        const reOverride = await harness.call<BalanceWrite>(buyer.token, 'POST', BALANCES_PATH, {
            valueMinor: 4_500_000,
            replaces: { kind: 'position', id: buyerPosId }
        });
        expect(reOverride.status).toBe(201);
        expect((await unified(buyer)).totalMinor).toBe(4_500_000);
        await harness.call(buyer.token, 'POST', `${BALANCES_PATH}/undo`, reOverride.body.undo);
        expect((await unified(buyer)).totalMinor).toBe(4_200_000);

        const seller = await harness.signUp('unified-partial-sell');
        const sellerPosId = await addPosition(seller, itubId, '1000');
        await harness.call(seller.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: sellerPosId }
        });
        expect((await harness.call(seller.token, 'PATCH', `/positions/${sellerPosId}`, { quantity: '500' })).status).toBe(200);
        expect((await unified(seller)).totalMinor).toBe(1_400_000);

        const undoer = await harness.signUp('unified-import-undo');
        const undoerPosId = await addPosition(undoer, itubId, '1000');
        const doubledImportId = await applyOperations(undoer, 'double-pos', [tradeOp(itubId, 'buy', '1000', addDays(TODAY, -2), 1)]);
        await harness.call(undoer.token, 'POST', BALANCES_PATH, {
            valueMinor: 6_000_000,
            replaces: { kind: 'position', id: undoerPosId }
        });
        expect((await unified(undoer)).totalMinor).toBe(6_000_000);
        await undoImport(undoer, doubledImportId);
        expect((await unified(undoer)).totalMinor).toBe(2_800_000);

        const holderOwner = await harness.signUp('rev-holder');
        const ana = await asRole(harness, holderOwner, 'editor');
        const wholeId = await addPosition(holderOwner, itubId, '1000');
        const anaPos = await harness.call(holderOwner.token, 'POST', '/positions', {
            assetId: itubId,
            quantity: '500',
            holderUserId: ana.user.id
        });
        expect(anaPos.status).toBe(201);
        await harness.call(holderOwner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: wholeId }
        });
        expect((await unified(holderOwner)).totalMinor).toBe(4_400_000);
        const departed = await harness.call(holderOwner.token, 'DELETE', `/members/${ana.user.id}`);
        expect(departed.status).toBe(204);
        expect((await unified(holderOwner)).totalMinor).toBe(4_200_000);
    });

    it('follows the target current group after class move or merge, respects active group totals and keeps chosen class', async () => {
        const owner = await harness.signUp('rev-class');
        const id = await addPosition(owner, itubId, '1000');
        const override = await harness.call<BalanceWrite>(owner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id }
        });
        expect(override.status).toBe(201);
        const classes = await harness.call<{ data: { id: string; systemKey: string | null }[] }>(owner.token, 'GET', '/allocation/classes');
        const rfClassId = classes.body.data.find((item) => item.systemKey === 'rf_ipca')!.id;
        const stocksClassId = classes.body.data.find((item) => item.systemKey === 'acoes_br')!.id;

        expect((await harness.call(owner.token, 'PUT', `/allocation/assignments/position/${id}`, { classId: rfClassId })).status).toBe(200);
        const afterMove = await unified(owner);
        expect(afterMove.totalMinor).toBe(3_000_000);
        expect(afterMove.groups.find((group) => group.group === 'stocks')?.items).toEqual([]);
        expect(afterMove.groups.find((group) => group.group === 'fixed_income')?.items[0]).toMatchObject({
            id: override.body.balance.id,
            group: 'fixed_income',
            valueMinor: 3_000_000
        });
        const listedMoved = await harness.call<InvestmentBalance[]>(owner.token, 'GET', BALANCES_PATH);
        expect(listedMoved.body).toEqual([expect.objectContaining({ id: override.body.balance.id, group: 'fixed_income' })]);

        const stocksTotal = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 1_000_000
        });
        expect(stocksTotal.status).toBe(200);
        expect(stocksTotal.body.replacedItems).toEqual([]);
        expect((await unified(owner)).totalMinor).toBe(4_000_000);
        await harness.call(owner.token, 'POST', `${BALANCES_PATH}/undo`, stocksTotal.body.undo);

        const rfTotal = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'fixed_income',
            valueMinor: 5_000_000
        });
        expect(rfTotal.status).toBe(200);
        expect(rfTotal.body.replacedItems).toEqual([
            expect.objectContaining({ kind: 'balance', id: override.body.balance.id, valueMinor: 3_000_000 })
        ]);
        expect((await unified(owner)).totalMinor).toBe(5_000_000);

        const laterTitle = await addTitle(owner, 'CDB Depois do Total', 500_000);
        const withLaterHolding = await unified(owner);
        expect(withLaterHolding.totalMinor).toBe(5_000_000);
        expect(withLaterHolding.groups.find((group) => group.group === 'fixed_income')?.replacedItems).toContainEqual(
            expect.objectContaining({ kind: 'fixed_income', id: laterTitle.id, replacedBy: 'group_total' })
        );

        const imabInStocks = await harness.call<CreatedPosition>(owner.token, 'POST', '/positions', {
            assetId: imabId,
            quantity: '10',
            classId: stocksClassId
        });
        expect(imabInStocks.status).toBe(201);
        const withChosenClass = await unified(owner);
        expect(withChosenClass.groups.find((group) => group.group === 'stocks')?.items).toEqual([
            expect.objectContaining({ id: imabInStocks.body.id, symbol: 'IMAB11', group: 'stocks', valueMinor: 80_000 })
        ]);

        const movedIntoTotal = await harness.signUp('rev-move-into-total');
        await harness.call(movedIntoTotal.token, 'PUT', `${BALANCES_PATH}/total`, { group: 'fixed_income', valueMinor: 5_000_000 });
        const movedPosId = await addPosition(movedIntoTotal, itubId, '1000');
        await harness.call(movedIntoTotal.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: movedPosId }
        });
        const movedClasses = await harness.call<{ data: { id: string; systemKey: string | null }[] }>(
            movedIntoTotal.token,
            'GET',
            '/allocation/classes'
        );
        const movedRfId = movedClasses.body.data.find((item) => item.systemKey === 'rf_ipca')!.id;
        await harness.call(movedIntoTotal.token, 'PUT', `/allocation/assignments/position/${movedPosId}`, { classId: movedRfId });
        const afterMoveIntoTotal = await unified(movedIntoTotal);
        expect(afterMoveIntoTotal.totalMinor).toBe(5_000_000);
        expect(afterMoveIntoTotal.groups.find((group) => group.group === 'stocks')?.items).toEqual([]);
        expect(afterMoveIntoTotal.groups.find((group) => group.group === 'fixed_income')?.replacedItems).toEqual([
            expect.objectContaining({ id: movedPosId, replacedBy: 'group_total' })
        ]);

        const merger = await harness.signUp('rev-class-merge');
        const mergedPosId = await addPosition(merger, itubId, '1000');
        await harness.call(merger.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: mergedPosId }
        });
        const mergerClasses = await harness.call<{ data: { id: string; systemKey: string | null }[] }>(
            merger.token,
            'GET',
            '/allocation/classes'
        );
        const mergerStocksId = mergerClasses.body.data.find((item) => item.systemKey === 'acoes_br')!.id;
        const mergerRfId = mergerClasses.body.data.find((item) => item.systemKey === 'rf_ipca')!.id;
        const merged = await harness.call(merger.token, 'POST', `/allocation/classes/${mergerStocksId}/merge`, {
            intoClassId: mergerRfId
        });
        expect(merged.status).toBe(200);
        expect((await unified(merger)).groups.find((group) => group.group === 'fixed_income')?.valueMinor).toBe(3_000_000);
        await harness.call(merger.token, 'PUT', `${BALANCES_PATH}/total`, { group: 'fixed_income', valueMinor: 5_000_000 });
        expect((await unified(merger)).totalMinor).toBe(5_000_000);
    });

    it('serializes first concurrent writes, keeps POST-then-PATCH undo, flags missing USD rate, labels spreadsheet and survives queue failure', async () => {
        const race = await harness.signUp('rev-race');
        const racePosId = await addPosition(race, itubId, '1000');
        await Promise.all([
            harness.call(race.token, 'PUT', `${BALANCES_PATH}/total`, { group: 'stocks', valueMinor: 5_000_000 }),
            harness.call(race.token, 'POST', BALANCES_PATH, { valueMinor: 3_000_000, replaces: { kind: 'position', id: racePosId } })
        ]);
        expect((await unified(race)).totalMinor).toBe(5_000_000);

        const doubleTap = await harness.signUp('rev-double-tap');
        const tapPosId = await addPosition(doubleTap, itubId, '1000');
        const [firstTap, secondTap] = await Promise.all([
            harness.call<BalanceWrite>(doubleTap.token, 'POST', BALANCES_PATH, {
                valueMinor: 3_000_000,
                replaces: { kind: 'position', id: tapPosId }
            }),
            harness.call<BalanceWrite>(doubleTap.token, 'POST', BALANCES_PATH, {
                valueMinor: 3_000_000,
                replaces: { kind: 'position', id: tapPosId }
            })
        ]);
        expect(firstTap.status).toBe(201);
        expect(secondTap.status).toBe(201);
        expect(firstTap.body.balance.id).toBe(secondTap.body.balance.id);
        expect((await harness.call<InvestmentBalance[]>(doubleTap.token, 'GET', BALANCES_PATH)).body).toHaveLength(1);

        const patchRepeat = await harness.call<BalanceWrite>(doubleTap.token, 'PATCH', `${BALANCES_PATH}/${firstTap.body.balance.id}`, {
            valueMinor: 3_000_000
        });
        expect(patchRepeat.status).toBe(200);
        expect(patchRepeat.body.undo).toEqual(firstTap.body.undo);
        await harness.call(doubleTap.token, 'POST', `${BALANCES_PATH}/undo`, patchRepeat.body.undo);
        expect((await unified(doubleTap)).totalMinor).toBe(2_800_000);

        const sheetOwner = await harness.signUp('rev-spreadsheet-name');
        const sheetPosId = await addPosition(sheetOwner, imabId, '10');
        await harness.call(sheetOwner.token, 'POST', BALANCES_PATH, {
            valueMinor: 90_000,
            replaces: { kind: 'position', id: sheetPosId }
        });
        const file = await harness.callRaw(sheetOwner.token, '/account/export/spreadsheets');
        const zip = await JSZip.loadAsync(file.bytes);
        const workbook = new Workbook();
        const bytes = await zip.file('carteira.xlsx')!.async('nodebuffer');
        await workbook.xlsx.load(bytes as unknown as Parameters<Workbook['xlsx']['load']>[0]);
        const sheet = workbook.getWorksheet('Saldos informados')!;
        expect(sheet.getCell('A2').value).toBe('It Now IMA-B');
        expect(sheet.getCell('B2').value).toBe('Renda fixa');

        const missingRateOwner = await harness.signUp('rev-missing-usd');
        const vooPosId = await addPosition(missingRateOwner, vooId, '4');
        await harness.pg.query(`DELETE FROM "ExchangeRates" WHERE "currency" = 'USD'`);
        try {
            const intlTotal = await harness.call<GroupTotalWrite>(missingRateOwner.token, 'PUT', `${BALANCES_PATH}/total`, {
                group: 'international',
                valueMinor: 2_000_000
            });
            expect(intlTotal.status).toBe(200);
            expect(intlTotal.body.replacedItems).toEqual([
                expect.objectContaining({
                    kind: 'position',
                    id: vooPosId,
                    symbol: 'VOO',
                    valueMinor: null,
                    missingRate: true,
                    missingQuote: false
                })
            ]);
            expect((await unified(missingRateOwner)).groups.find((group) => group.group === 'international')?.replacedItems).toEqual([
                expect.objectContaining({
                    kind: 'position',
                    id: vooPosId,
                    symbol: 'VOO',
                    valueMinor: null,
                    missingRate: true,
                    missingQuote: false,
                    replacedBy: 'group_total'
                })
            ]);
        } finally {
            await seedUsdRate(harness, '5.42');
        }

        const queueFailOwner = await harness.signUp('rev-queue-failure');
        const missingQuotePosId = await addPosition(queueFailOwner, alwaysMissingQuoteId, '10');
        const originalPublish = publisher.publish.bind(publisher);
        publisher.publish = () => Promise.reject(new Error('queue down'));
        try {
            const savedTotal = await harness.call<GroupTotalWrite>(queueFailOwner.token, 'PUT', `${BALANCES_PATH}/total`, {
                group: 'stocks',
                valueMinor: 500_000
            });
            expect(savedTotal.status).toBe(200);
            expect(savedTotal.body.replacedItems).toEqual([
                expect.objectContaining({
                    kind: 'position',
                    id: missingQuotePosId,
                    symbol: 'NOQU4',
                    valueMinor: null,
                    missingQuote: true,
                    missingRate: false
                })
            ]);
            const afterQueueFail = await unified(queueFailOwner);
            expect(afterQueueFail.totalMinor).toBe(500_000);
            expect(afterQueueFail.groups.find((group) => group.group === 'stocks')?.replacedItems).toEqual([
                expect.objectContaining({
                    kind: 'position',
                    id: missingQuotePosId,
                    symbol: 'NOQU4',
                    valueMinor: null,
                    missingQuote: true,
                    missingRate: false,
                    replacedBy: 'group_total'
                })
            ]);
        } finally {
            publisher.publish = originalPublish;
        }
    });

    it('exports effective balances in JSON export and reuses repeated identical group totals so undo restores the original state', async () => {
        const exportOwner = await harness.signUp('rev-json-export');
        const movedPosId = await addPosition(exportOwner, itubId, '1000');
        const stalePosId = await addPosition(exportOwner, imabId, '10');
        const activeOverride = await harness.call<BalanceWrite>(exportOwner.token, 'POST', BALANCES_PATH, {
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: movedPosId }
        });
        await harness.call(exportOwner.token, 'POST', BALANCES_PATH, {
            valueMinor: 90_000,
            replaces: { kind: 'position', id: stalePosId }
        });
        const exportClasses = await harness.call<{ data: { id: string; systemKey: string | null }[] }>(
            exportOwner.token,
            'GET',
            '/allocation/classes'
        );
        const rfClassId = exportClasses.body.data.find((item) => item.systemKey === 'rf_ipca')!.id;
        await harness.call(exportOwner.token, 'PUT', `/allocation/assignments/position/${movedPosId}`, { classId: rfClassId });
        await harness.call(exportOwner.token, 'PATCH', `/positions/${stalePosId}`, { quantity: '20' });

        const exported = await harness.call<{ sections: { 'investment-balances': { balances: InvestmentBalance[] } } }>(
            exportOwner.token,
            'GET',
            '/account/export'
        );
        expect(exported.status).toBe(200);
        expect(exported.body.sections['investment-balances'].balances).toEqual([
            expect.objectContaining({ id: activeOverride.body.balance.id, group: 'fixed_income', valueMinor: 3_000_000 })
        ]);

        const repeatOwner = await harness.signUp('rev-repeat-total');
        const free = await harness.call<BalanceWrite>(repeatOwner.token, 'POST', BALANCES_PATH, {
            group: 'stocks',
            name: 'Carteira XP',
            valueMinor: 500_000
        });
        await addPosition(repeatOwner, itubId, '1000');

        const firstTotal = await harness.call<GroupTotalWrite>(repeatOwner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 4_000_000
        });
        const secondTotal = await harness.call<GroupTotalWrite>(repeatOwner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 4_000_000
        });
        expect(firstTotal.status).toBe(200);
        expect(secondTotal.status).toBe(200);
        expect(secondTotal.body.balance.id).toBe(firstTotal.body.balance.id);
        expect(secondTotal.body.undo).toEqual(firstTotal.body.undo);
        expect(secondTotal.body.replacedItems).toEqual(firstTotal.body.replacedItems);

        const undone = await harness.call<BalanceUndoResult>(repeatOwner.token, 'POST', `${BALANCES_PATH}/undo`, secondTotal.body.undo);
        expect(undone.status).toBe(200);
        expect(undone.body.revertedIds.sort()).toEqual([firstTotal.body.balance.id, free.body.balance.id].sort());
        expect(undone.body.skippedIds).toEqual([]);
        expect((await unified(repeatOwner)).totalMinor).toBe(3_300_000);
        expect((await harness.call<InvestmentBalance[]>(repeatOwner.token, 'GET', BALANCES_PATH)).body).toEqual([free.body.balance]);
    });
});

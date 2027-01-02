import { Workbook } from 'exceljs';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GroupContributionsAccountExporter } from '../../src/modules/contribution/services/group-contributions-account.exporter';
import {
    RegisterGroupContributionResponse,
    UndoGroupContributionResponse
} from '../../src/modules/contribution/validation/group-contribution-register.schemas';
import { GroupTargetsWriteResponse } from '../../src/modules/contribution/validation/group-targets.schemas';
import {
    BalanceUndoResult,
    BalanceWrite,
    GroupTotalWrite,
    InvestmentBalance
} from '../../src/modules/investment-balances/services/investment-balances.service';
import { UnifiedPortfolioResponse } from '../../src/modules/unified-portfolio/validation/unified-portfolio.schemas';
import { DateUtil } from '../../src/shared/utils/date.util';
import { IdUtil } from '../../src/shared/utils/id.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

const TARGETS_PATH: string = '/portfolio/group-targets';
const REGISTER_PATH: string = '/portfolio/contributions/groups/register';
const UNDO_PATH: string = '/portfolio/contributions/groups/undo';
const BALANCES_PATH: string = '/investment-balances';
const UNIFIED_PATH: string = '/portfolio/unified';

const PROTOTYPE_SPLIT = [
    { group: 'fixed_income', targetBps: 6000 },
    { group: 'stocks', targetBps: 2500 },
    { group: 'real_estate_funds', targetBps: 1500 },
    { group: 'international', targetBps: 0 },
    { group: 'crypto', targetBps: 0 }
] as const;

const HALF_SPLIT = [
    { group: 'fixed_income', targetBps: 5000 },
    { group: 'stocks', targetBps: 5000 }
] as const;

interface ProblemBody {
    readonly type: string;
    readonly meta?: Record<string, unknown>;
}

describe('group contribution register and undo', () => {
    let harness: AllocationHarness;
    let bovaId: string;

    beforeAll(async () => {
        harness = await AllocationHarness.start('group_contribution_register', new CapturingPublisher());
        bovaId = await seedAsset(
            harness,
            {
                symbol: 'BOVA11',
                classKey: 'acoes_br',
                market: 'B3',
                typeGroup: 'acoes_br',
                currency: 'BRL',
                quantity: '100',
                price: '90',
                provider: 'brapi'
            },
            false
        );
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function addBalance(account: Account, payload: Record<string, unknown>): Promise<BalanceWrite> {
        const result = await harness.call<BalanceWrite>(account.token, 'POST', BALANCES_PATH, payload);
        expect(result.status).toBe(201);
        return result.body;
    }

    async function saveSplit(
        account: Account,
        targets: readonly { readonly group: string; readonly targetBps: number }[] = PROTOTYPE_SPLIT
    ): Promise<GroupTargetsWriteResponse> {
        const result = await harness.call<GroupTargetsWriteResponse>(account.token, 'PUT', TARGETS_PATH, { targets });
        expect(result.status).toBe(200);
        return result.body;
    }

    async function seedPrototypePortfolio(account: Account): Promise<void> {
        await addBalance(account, { group: 'fixed_income', name: 'CDB', valueMinor: 4_240_000 });
        await addBalance(account, { group: 'stocks', name: 'ETF ações', valueMinor: 900_000 });
        await addBalance(account, { group: 'real_estate_funds', name: 'FIIs', valueMinor: 1_100_000 });
        await saveSplit(account);
    }

    async function readUnified(account: Account): Promise<UnifiedPortfolioResponse> {
        const result = await harness.call<UnifiedPortfolioResponse>(account.token, 'GET', UNIFIED_PATH);
        expect(result.status).toBe(200);
        return result.body;
    }

    async function listBalances(account: Account): Promise<InvestmentBalance[]> {
        const result = await harness.call<InvestmentBalance[]>(account.token, 'GET', BALANCES_PATH);
        expect(result.status).toBe(200);
        return result.body;
    }

    async function registerContribution(account: Account, payload: Record<string, unknown>): Promise<RegisterGroupContributionResponse> {
        const result = await harness.call<RegisterGroupContributionResponse>(account.token, 'POST', REGISTER_PATH, payload);
        expect(result.status).toBe(200);
        return result.body;
    }

    async function undoContribution(
        account: Account,
        payload: { readonly changeId: string; readonly balanceIds: readonly string[] }
    ): Promise<UndoGroupContributionResponse> {
        const result = await harness.call<UndoGroupContributionResponse>(account.token, 'POST', UNDO_PATH, payload);
        expect(result.status).toBe(200);
        return result.body;
    }

    function groupValueOf(portfolio: UnifiedPortfolioResponse, group: string): number {
        return portfolio.groups.find((item) => item.group === group)?.valueMinor ?? 0;
    }

    it('aporte do protótipo de R$ 1.200 entra como saldo de aporte em ações, não cria ativo nem gasto e reverte inteiro', async () => {
        const owner = await harness.signUp('reg-proto-1200');
        await seedPrototypePortfolio(owner);
        const requestId = IdUtil.newId();

        const registered = await registerContribution(owner, {
            requestId,
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });

        expect(registered).toMatchObject({
            requestId,
            currency: 'BRL',
            amountMinor: 120_000,
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 6_360_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(registered.undo.balanceIds).toEqual([registered.allocations[0]!.balanceId]);

        const after = await readUnified(owner);
        expect(after.totalMinor).toBe(6_360_000);
        expect(groupValueOf(after, 'fixed_income')).toBe(4_240_000);
        expect(groupValueOf(after, 'stocks')).toBe(1_020_000);
        expect(groupValueOf(after, 'real_estate_funds')).toBe(1_100_000);

        const created = (await listBalances(owner)).find((item) => item.id === registered.allocations[0]!.balanceId);
        expect(created).toMatchObject({
            group: 'stocks',
            valueMinor: 120_000,
            source: 'contribution',
            isGroupTotal: false,
            replaces: null,
            name: null,
            bank: null,
            product: null,
            uncertain: false
        });

        const sideEffects = await harness.pg.query<{ positions: number; titles: number; transactions: number }>(
            `SELECT
                (SELECT count(*)::int FROM "Positions" WHERE "companyId" = $1) AS positions,
                (SELECT count(*)::int FROM "FixedIncomeTitles" WHERE "companyId" = $1) AS titles,
                (SELECT count(*)::int FROM "Transactions" WHERE "companyId" = $1) AS transactions`,
            [owner.company.id]
        );
        expect(sideEffects.rows[0]).toEqual({ positions: 0, titles: 0, transactions: 0 });

        expect(await undoContribution(owner, registered.undo)).toEqual({
            revertedIds: registered.undo.balanceIds,
            skippedIds: []
        });
        expect(await undoContribution(owner, registered.undo)).toEqual({ revertedIds: [], skippedIds: [] });

        const restored = await readUnified(owner);
        expect(restored.totalMinor).toBe(6_240_000);
        expect(groupValueOf(restored, 'stocks')).toBe(900_000);
    });

    it('aporte de R$ 9.000 em dois grupos usa um único desfazer, trata linha alterada e funciona pelo undo de saldos', async () => {
        const owner = await harness.signUp('reg-proto-9000');
        await seedPrototypePortfolio(owner);

        const first = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 900_000,
            allocations: [
                { group: 'stocks', amountMinor: 857_374 },
                { group: 'fixed_income', amountMinor: 42_626 }
            ]
        });

        expect(first.totalBeforeMinor).toBe(6_240_000);
        expect(first.totalAfterMinor).toBe(7_140_000);
        expect(first.allocations.map((item) => [item.group, item.amountMinor])).toEqual([
            ['fixed_income', 42_626],
            ['stocks', 857_374]
        ]);

        const afterFirst = await readUnified(owner);
        expect(afterFirst.totalMinor).toBe(7_140_000);
        expect(groupValueOf(afterFirst, 'fixed_income')).toBe(4_282_626);
        expect(groupValueOf(afterFirst, 'stocks')).toBe(1_757_374);
        expect(groupValueOf(afterFirst, 'real_estate_funds')).toBe(1_100_000);

        const batchRows = await harness.pg.query<{ changeId: string; source: string }>(
            'SELECT "changeId", source FROM "InvestmentBalances" WHERE "companyId" = $1 AND id = ANY($2::uuid[])',
            [owner.company.id, first.undo.balanceIds]
        );
        expect(batchRows.rows).toHaveLength(2);
        expect(new Set(batchRows.rows.map((row) => row.changeId))).toEqual(new Set([first.undo.changeId]));
        expect(new Set(batchRows.rows.map((row) => row.source))).toEqual(new Set(['contribution']));

        const undone = await undoContribution(owner, first.undo);
        expect(undone.skippedIds).toEqual([]);
        expect(undone.revertedIds.sort()).toEqual([...first.undo.balanceIds].sort());

        const back = await readUnified(owner);
        expect(back.totalMinor).toBe(6_240_000);
        expect(groupValueOf(back, 'fixed_income')).toBe(4_240_000);
        expect(groupValueOf(back, 'stocks')).toBe(900_000);

        const second = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 900_000,
            allocations: [
                { group: 'fixed_income', amountMinor: 42_626 },
                { group: 'stocks', amountMinor: 857_374 }
            ]
        });
        const viaBalances = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, second.undo);
        expect(viaBalances.status).toBe(200);
        expect(viaBalances.body.skippedIds).toEqual([]);
        expect(viaBalances.body.revertedIds.sort()).toEqual([...second.undo.balanceIds].sort());
        expect((await readUnified(owner)).totalMinor).toBe(6_240_000);

        const third = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 900_000,
            allocations: [
                { group: 'fixed_income', amountMinor: 42_626 },
                { group: 'stocks', amountMinor: 857_374 }
            ]
        });
        const modifiedId = third.allocations[0]!.balanceId;
        const untouchedId = third.allocations[1]!.balanceId;
        await harness.pg.query(
            'UPDATE "InvestmentBalances" SET "changeId" = gen_random_uuid(), "valueMinor" = 50000 WHERE "companyId" = $1 AND id = $2',
            [owner.company.id, modifiedId]
        );
        expect(await undoContribution(owner, third.undo)).toEqual({
            revertedIds: [untouchedId],
            skippedIds: [modifiedId]
        });
        const partialAfter = await readUnified(owner);
        expect(groupValueOf(partialAfter, 'fixed_income')).toBe(4_290_000);
        expect(groupValueOf(partialAfter, 'stocks')).toBe(900_000);
    });

    it('soma o aporte sobre total digitado ativo sem contar posição duas vezes e novo total substitui os dois', async () => {
        const owner = await harness.signUp('reg-group-total');
        const pos = await harness.call<{ id: string }>(owner.token, 'POST', '/positions', { assetId: bovaId, quantity: '100' });
        expect(pos.status).toBe(201);
        await addBalance(owner, { group: 'fixed_income', name: 'CDB', valueMinor: 4_240_000 });
        await addBalance(owner, { group: 'real_estate_funds', name: 'FIIs', valueMinor: 1_100_000 });
        await saveSplit(owner);

        const initialTotal = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 900_000
        });
        expect(initialTotal.status).toBe(200);

        const before = await readUnified(owner);
        expect(before.totalMinor).toBe(6_240_000);
        const stocksBefore = before.groups.find((item) => item.group === 'stocks')!;
        expect(stocksBefore.valueMinor).toBe(900_000);
        expect(stocksBefore.hasGroupTotal).toBe(true);
        expect(stocksBefore.replacedItems.map((item) => [item.kind, item.id, item.replacedBy])).toEqual([
            ['position', pos.body.id, 'group_total']
        ]);

        const registered = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(registered.totalBeforeMinor).toBe(6_240_000);
        expect(registered.totalAfterMinor).toBe(6_360_000);

        const afterContribution = await readUnified(owner);
        expect(afterContribution.totalMinor).toBe(6_360_000);
        const stocksAfter = afterContribution.groups.find((item) => item.group === 'stocks')!;
        expect(stocksAfter.valueMinor).toBe(1_020_000);
        expect(stocksAfter.hasGroupTotal).toBe(true);
        expect(stocksAfter.items.map((item) => [item.id, item.valueMinor, item.isGroupTotal, item.balanceSource])).toEqual([
            [initialTotal.body.balance.id, 900_000, true, 'manual'],
            [registered.allocations[0]!.balanceId, 120_000, false, 'contribution']
        ]);
        expect(stocksAfter.replacedItems.map((item) => item.id)).toEqual([pos.body.id]);

        const newTotal = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 1_150_000
        });
        expect(newTotal.status).toBe(200);
        expect(newTotal.body.replacedItems.map((item) => item.id).sort()).toEqual(
            [initialTotal.body.balance.id, registered.allocations[0]!.balanceId, pos.body.id].sort()
        );

        const afterNewTotal = await readUnified(owner);
        expect(afterNewTotal.totalMinor).toBe(6_490_000);
        expect(groupValueOf(afterNewTotal, 'stocks')).toBe(1_150_000);

        const undoNewTotal = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, newTotal.body.undo);
        expect(undoNewTotal.status).toBe(200);
        expect(undoNewTotal.body.skippedIds).toEqual([]);
        const afterUndoNewTotal = await readUnified(owner);
        expect(afterUndoNewTotal.totalMinor).toBe(6_360_000);
        expect(groupValueOf(afterUndoNewTotal, 'stocks')).toBe(1_020_000);
    });

    it('recalcula no servidor e recusa soma errada, sem divisão, em dúvida, plano alterado, data futura e corrida', async () => {
        const owner = await harness.signUp('reg-validation');
        await addBalance(owner, { group: 'fixed_income', valueMinor: 4_240_000 });
        await addBalance(owner, { group: 'stocks', valueMinor: 900_000 });
        await addBalance(owner, { group: 'real_estate_funds', valueMinor: 1_100_000 });

        const missingSplit = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(missingSplit.status).toBe(422);
        expect(missingSplit.body.type).toBe('contribution.missing_split');

        await saveSplit(owner);

        const badSum = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 100_000 }]
        });
        expect(badSum.status).toBe(422);
        expect(badSum.body.type).toBe('contribution.allocations_amount_mismatch');

        const uncertain = await addBalance(owner, { group: 'crypto', valueMinor: 10_000, uncertain: true });
        const blocked = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(blocked.status).toBe(422);
        expect(blocked.body.type).toBe('contribution.uncertain_balances');
        expect((await harness.call(owner.token, 'DELETE', `${BALANCES_PATH}/${uncertain.balance.id}`)).status).toBe(200);

        const timezone = 'Pacific/Kiritimati';
        await harness.pg.query('UPDATE "Companies" SET timezone = $1 WHERE id = $2', [timezone, owner.company.id]);
        const tomorrow = DateUtil.shiftIsoDate(DateUtil.localDateIn(timezone), 1);
        const futureDate = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }],
            valueDate: tomorrow
        });
        expect(futureDate.status).toBe(422);
        expect(futureDate.body.type).toBe('investment_balances.date_in_future');

        const splitChanged = await harness.signUp('reg-split-changed');
        await seedPrototypePortfolio(splitChanged);
        await saveSplit(splitChanged, HALF_SPLIT);
        const staleSplit = await harness.call<ProblemBody>(splitChanged.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 900_000,
            allocations: [
                { group: 'fixed_income', amountMinor: 42_626 },
                { group: 'stocks', amountMinor: 857_374 }
            ]
        });
        expect(staleSplit.status).toBe(409);
        expect(staleSplit.body.type).toBe('contribution.plan_changed');
        expect((await readUnified(splitChanged)).totalMinor).toBe(6_240_000);

        const portfolioChanged = await harness.signUp('reg-portfolio-changed');
        await seedPrototypePortfolio(portfolioChanged);
        await addBalance(portfolioChanged, { group: 'stocks', valueMinor: 1_500_000 });
        const stalePortfolio = await harness.call<ProblemBody>(portfolioChanged.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(stalePortfolio.status).toBe(409);
        expect(stalePortfolio.body.type).toBe('contribution.plan_changed');
        expect((await readUnified(portfolioChanged)).totalMinor).toBe(7_740_000);

        const raceOwner = await harness.signUp('reg-distinct-race');
        await seedPrototypePortfolio(raceOwner);
        const [raceA, raceB] = await Promise.all([
            harness.call<RegisterGroupContributionResponse | ProblemBody>(raceOwner.token, 'POST', REGISTER_PATH, {
                requestId: IdUtil.newId(),
                amountMinor: 900_000,
                allocations: [
                    { group: 'fixed_income', amountMinor: 42_626 },
                    { group: 'stocks', amountMinor: 857_374 }
                ]
            }),
            harness.call<RegisterGroupContributionResponse | ProblemBody>(raceOwner.token, 'POST', REGISTER_PATH, {
                requestId: IdUtil.newId(),
                amountMinor: 900_000,
                allocations: [
                    { group: 'fixed_income', amountMinor: 42_626 },
                    { group: 'stocks', amountMinor: 857_374 }
                ]
            })
        ]);
        expect([raceA.status, raceB.status].sort((left, right) => left - right)).toEqual([200, 409]);
        const failed = raceA.status === 409 ? (raceA.body as ProblemBody) : (raceB.body as ProblemBody);
        expect(failed.type).toBe('contribution.plan_changed');
        expect((await readUnified(raceOwner)).totalMinor).toBe(7_140_000);
    });

    it('garante idempotência no banco em toques simultâneos, corpo diferente, repetição após desfazer e corrida no undo', async () => {
        const owner = await harness.signUp('reg-idempotency');
        await seedPrototypePortfolio(owner);
        const requestId = IdUtil.newId();
        const payload = {
            requestId,
            amountMinor: 900_000,
            allocations: [
                { group: 'stocks', amountMinor: 857_374 },
                { group: 'fixed_income', amountMinor: 42_626 }
            ]
        };

        const [tapA, tapB] = await Promise.all([registerContribution(owner, payload), registerContribution(owner, payload)]);
        expect(tapB).toEqual(tapA);
        expect((await readUnified(owner)).totalMinor).toBe(7_140_000);

        const regCount = await harness.pg.query<{ n: number }>(
            'SELECT count(*)::int AS n FROM "PortfolioGroupContributions" WHERE "companyId" = $1',
            [owner.company.id]
        );
        expect(regCount.rows[0]?.n).toBe(1);

        const diffAmount = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId,
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(diffAmount.status).toBe(409);
        expect(diffAmount.body.type).toBe('contribution.request_id_conflict');

        const diffDate = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            ...payload,
            valueDate: '2026-10-02'
        });
        expect(diffDate.status).toBe(409);
        expect(diffDate.body.type).toBe('contribution.request_id_conflict');
        expect((await readUnified(owner)).totalMinor).toBe(7_140_000);

        const [undoA, undoB] = await Promise.all([undoContribution(owner, tapA.undo), undoContribution(owner, tapA.undo)]);
        expect(undoA.revertedIds.length + undoB.revertedIds.length).toBe(2);
        expect(undoA.skippedIds).toEqual([]);
        expect(undoB.skippedIds).toEqual([]);
        expect((await readUnified(owner)).totalMinor).toBe(6_240_000);

        const repeatAfterUndo = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, payload);
        expect(repeatAfterUndo.status).toBe(409);
        expect(repeatAfterUndo.body.type).toBe('contribution.request_already_undone');

        const diffAfterUndo = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId,
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(diffAfterUndo.status).toBe(409);
        expect(diffAfterUndo.body.type).toBe('contribution.request_id_conflict');
        expect((await readUnified(owner)).totalMinor).toBe(6_240_000);

        const freshId = IdUtil.newId();
        const fresh = await registerContribution(owner, {
            requestId: freshId,
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect((await readUnified(owner)).totalMinor).toBe(6_360_000);
        expect(await undoContribution(owner, tapA.undo)).toEqual({ revertedIds: [], skippedIds: [] });

        const viaBalances = await harness.call<BalanceUndoResult>(owner.token, 'POST', `${BALANCES_PATH}/undo`, fresh.undo);
        expect(viaBalances.status).toBe(200);
        expect(viaBalances.body.revertedIds).toEqual(fresh.undo.balanceIds);
        const repeatAfterDirectUndo = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: freshId,
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(repeatAfterDirectUndo.status).toBe(409);
        expect(repeatAfterDirectUndo.body.type).toBe('contribution.request_already_undone');

        const superseded = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        await addBalance(owner, { group: 'crypto', valueMinor: 50_000 });
        expect(await undoContribution(owner, superseded.undo)).toEqual({
            revertedIds: [],
            skippedIds: superseded.undo.balanceIds
        });
        expect((await readUnified(owner)).totalMinor).toBe(6_410_000);
    });

    it('exige sessão, restringe a editor, isola empresa, valida entrada, exporta JSON/planilha e apaga em cascata', async () => {
        const owner = await harness.signUp('reg-roles-owner');
        const viewer = await asRole(harness, owner, 'viewer');
        const editor = await asRole(harness, owner, 'editor');
        const other = await harness.signUp('reg-roles-other');
        await seedPrototypePortfolio(owner);
        await seedPrototypePortfolio(other);

        const sharedRequestId = IdUtil.newId();
        const body = {
            requestId: sharedRequestId,
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        };
        const fakeUndo = { changeId: IdUtil.newId(), balanceIds: [IdUtil.newId()] };

        expect((await harness.call(null, 'POST', REGISTER_PATH, body)).status).toBe(401);
        expect((await harness.call(null, 'POST', UNDO_PATH, fakeUndo)).status).toBe(401);
        expect((await harness.call(viewer.token, 'POST', REGISTER_PATH, body)).status).toBe(403);
        expect((await harness.call(viewer.token, 'POST', UNDO_PATH, fakeUndo)).status).toBe(403);

        for (const invalid of [
            { requestId: 'bad', amountMinor: 120_000, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
            { requestId: IdUtil.newId(), amountMinor: 0, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
            { requestId: IdUtil.newId(), amountMinor: 120_000, allocations: [] },
            {
                requestId: IdUtil.newId(),
                amountMinor: 120_000,
                allocations: [
                    { group: 'stocks', amountMinor: 60_000 },
                    { group: 'stocks', amountMinor: 60_000 }
                ]
            },
            {
                requestId: IdUtil.newId(),
                amountMinor: 120_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }],
                companyId: owner.company.id
            }
        ]) {
            expect((await harness.call(owner.token, 'POST', REGISTER_PATH, invalid)).status).toBe(400);
        }
        expect((await harness.call(owner.token, 'POST', UNDO_PATH, { changeId: IdUtil.newId(), balanceIds: [] })).status).toBe(400);

        const mine = await registerContribution(editor, body);
        const theirs = await registerContribution(other, body);
        expect(theirs.requestId).toBe(sharedRequestId);
        expect(await undoContribution(other, mine.undo)).toEqual({
            revertedIds: [],
            skippedIds: mine.undo.balanceIds
        });
        expect((await readUnified(owner)).totalMinor).toBe(6_360_000);

        const exporter = harness.app.get(GroupContributionsAccountExporter, { strict: false });
        const crossExport = await harness.inCompany(other.company.id, async () => exporter.exportAll(owner.company.id));
        expect(crossExport.registrations).toHaveLength(1);
        expect(crossExport.registrations[0]).toMatchObject({
            requestId: sharedRequestId,
            changeId: mine.undo.changeId,
            currency: 'BRL',
            amountMinor: 120_000,
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 6_360_000,
            undoneAt: null
        });

        const exported = await harness.call<{ sections: Record<string, unknown> }>(owner.token, 'GET', '/account/export');
        expect(exported.status).toBe(200);
        expect(exported.body.sections['portfolio-group-contributions']).toEqual(crossExport);

        const spreadsheets = await harness.callRaw(owner.token, '/account/export/spreadsheets');
        expect(spreadsheets.status).toBe(200);
        const zip = await JSZip.loadAsync(spreadsheets.bytes);
        const workbook = new Workbook();
        const bytes = await zip.file('carteira.xlsx')!.async('nodebuffer');
        await workbook.xlsx.load(bytes as unknown as Parameters<Workbook['xlsx']['load']>[0]);
        const sheet = workbook.getWorksheet('Saldos informados');
        expect(sheet).toBeDefined();
        const origins: unknown[] = [];
        sheet?.eachRow((row, rowNumber) => {
            if (rowNumber > 1) {
                origins.push(row.getCell(7).value);
            }
        });
        expect(origins).toContain('Aporte');

        const deleted = await harness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email });
        expect(deleted.status).toBe(204);
        const remaining = await harness.pg.query(
            `SELECT id FROM "PortfolioGroupContributions" WHERE "companyId" = $1
             UNION ALL SELECT id FROM "InvestmentBalances" WHERE "companyId" = $1
             UNION ALL SELECT id FROM "InvestmentBalanceChanges" WHERE "companyId" = $1`,
            [owner.company.id]
        );
        expect(remaining.rows).toEqual([]);
        expect((await readUnified(other)).totalMinor).toBe(6_360_000);
    });
});

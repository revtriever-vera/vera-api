import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    GroupTargetsWriteResponse,
    RegisterGroupContributionResponse
} from '../../src/modules/contribution/validation/group-targets.schemas';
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
const BALANCES_PATH: string = '/investment-balances';
const UNDO_PATH: string = '/investment-balances/undo';
const UNIFIED_PATH: string = '/portfolio/unified';

const PROTOTYPE_TOTAL: number = 6_240_000;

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

    async function undoBatch(account: Account, payload: RegisterGroupContributionResponse): Promise<BalanceUndoResult> {
        const result = await harness.call<BalanceUndoResult>(account.token, 'POST', UNDO_PATH, payload);
        expect(result.status).toBe(200);
        return result.body;
    }

    function groupValueOf(portfolio: UnifiedPortfolioResponse, group: string): number {
        return portfolio.groups.find((item) => item.group === group)?.valueMinor ?? 0;
    }

    it('includes a fixed income contribution in the FGC total once its bank and product are confirmed', async () => {
        const owner = await harness.signUp('reg-fgc');
        const cdb = await addBalance(owner, { group: 'fixed_income', bank: 'Nubank', product: 'CDB', valueMinor: 20_000_000 });
        await saveSplit(owner, [{ group: 'fixed_income', targetBps: 10_000 }]);
        const contribution = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 6_000_000,
            totalBeforeMinor: 20_000_000,
            allocations: [{ group: 'fixed_income', amountMinor: 6_000_000 }]
        });
        expect((await readUnified(owner)).fgc.groups).toMatchObject([{ state: 'none', totalMinor: 20_000_000, itemIds: [cdb.balance.id] }]);

        const edited = await harness.call<BalanceWrite>(owner.token, 'PATCH', `${BALANCES_PATH}/${contribution.balanceIds[0]!}`, {
            bank: 'Nubank',
            product: 'CDB',
            valueMinor: 6_000_000
        });
        expect(edited.status).toBe(200);
        expect(edited.body.balance.source).toBe('contribution');
        expect((await readUnified(owner)).fgc.groups).toMatchObject([{ displayName: 'Nubank', state: 'above', totalMinor: 26_000_000 }]);
    });

    it('protótipo R$ 1.200 entra como saldo de aporte sem criar ativo nem gasto e reverte via /investment-balances/undo', async () => {
        const owner = await harness.signUp('reg-proto-1200');
        await seedPrototypePortfolio(owner);

        const requestId = IdUtil.newId();
        const undo = await registerContribution(owner, {
            requestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(Object.keys(undo).sort()).toEqual(['balanceIds', 'changeId']);
        expect(undo.changeId).toBe(requestId);
        expect(undo.balanceIds).toHaveLength(1);

        const after = await readUnified(owner);
        expect(after.totalMinor).toBe(6_360_000);
        expect(groupValueOf(after, 'fixed_income')).toBe(4_240_000);
        expect(groupValueOf(after, 'stocks')).toBe(1_020_000);
        expect(groupValueOf(after, 'real_estate_funds')).toBe(1_100_000);

        const created = (await listBalances(owner)).find((item) => item.id === undo.balanceIds[0]);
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

        expect(await undoBatch(owner, undo)).toEqual({ revertedIds: undo.balanceIds, skippedIds: [] });
        expect(await undoBatch(owner, undo)).toEqual({ revertedIds: [], skippedIds: [] });
        expect((await readUnified(owner)).totalMinor).toBe(PROTOTYPE_TOTAL);
    });

    it('protótipo R$ 9.000 em dois grupos volta inteiro em um único desfazer e pula linha alterada', async () => {
        const owner = await harness.signUp('reg-proto-9000');
        await seedPrototypePortfolio(owner);

        const first = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 900_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [
                { group: 'stocks', amountMinor: 857_374 },
                { group: 'fixed_income', amountMinor: 42_626 }
            ]
        });
        expect(first.balanceIds).toHaveLength(2);

        const afterFirst = await readUnified(owner);
        expect(afterFirst.totalMinor).toBe(7_140_000);
        expect(groupValueOf(afterFirst, 'fixed_income')).toBe(4_282_626);
        expect(groupValueOf(afterFirst, 'stocks')).toBe(1_757_374);
        expect(groupValueOf(afterFirst, 'real_estate_funds')).toBe(1_100_000);

        const undone = await undoBatch(owner, first);
        expect(undone.skippedIds).toEqual([]);
        expect(undone.revertedIds.sort()).toEqual([...first.balanceIds].sort());

        const back = await readUnified(owner);
        expect(back.totalMinor).toBe(PROTOTYPE_TOTAL);
        expect(groupValueOf(back, 'fixed_income')).toBe(4_240_000);
        expect(groupValueOf(back, 'stocks')).toBe(900_000);

        const second = await registerContribution(owner, {
            requestId: IdUtil.newId(),
            amountMinor: 900_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [
                { group: 'fixed_income', amountMinor: 42_626 },
                { group: 'stocks', amountMinor: 857_374 }
            ]
        });
        const modifiedId = second.balanceIds[0]!;
        const untouchedId = second.balanceIds[1]!;
        await harness.pg.query(
            'UPDATE "InvestmentBalances" SET "changeId" = gen_random_uuid(), "valueMinor" = 50000 WHERE "companyId" = $1 AND id = $2',
            [owner.company.id, modifiedId]
        );
        expect(await undoBatch(owner, second)).toEqual({ revertedIds: [untouchedId], skippedIds: [modifiedId] });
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

        const requestId = IdUtil.newId();
        const contribution = await registerContribution(owner, {
            requestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });

        const afterContribution = await readUnified(owner);
        expect(afterContribution.totalMinor).toBe(6_360_000);
        const stocksAfter = afterContribution.groups.find((item) => item.group === 'stocks')!;
        expect(stocksAfter.valueMinor).toBe(1_020_000);
        expect(stocksAfter.hasGroupTotal).toBe(true);
        expect(stocksAfter.items.map((item) => [item.id, item.valueMinor, item.isGroupTotal, item.balanceSource])).toEqual([
            [initialTotal.body.balance.id, 900_000, true, 'manual'],
            [contribution.balanceIds[0], 120_000, false, 'contribution']
        ]);
        expect(stocksAfter.replacedItems.map((item) => item.id)).toEqual([pos.body.id]);

        const newTotal = await harness.call<GroupTotalWrite>(owner.token, 'PUT', `${BALANCES_PATH}/total`, {
            group: 'stocks',
            valueMinor: 1_150_000
        });
        expect(newTotal.status).toBe(200);
        expect(newTotal.body.replacedItems.map((item) => item.id).sort()).toEqual(
            [initialTotal.body.balance.id, contribution.balanceIds[0]!, pos.body.id].sort()
        );
        expect((await readUnified(owner)).totalMinor).toBe(6_490_000);

        const repeatAfterReplace = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(repeatAfterReplace.status).toBe(409);
        expect(repeatAfterReplace.body.type).toBe('contribution.request_already_used');

        const undoNewTotal = await harness.call<BalanceUndoResult>(owner.token, 'POST', UNDO_PATH, newTotal.body.undo);
        expect(undoNewTotal.status).toBe(200);
        expect((await readUnified(owner)).totalMinor).toBe(6_360_000);
    });

    it('recalcula no servidor e recusa soma errada, sem divisão, em dúvida, carteira/divisão mudadas, data futura e duas abas com mesma divisão', async () => {
        const owner = await harness.signUp('reg-validation');
        await addBalance(owner, { group: 'fixed_income', valueMinor: 4_240_000 });
        await addBalance(owner, { group: 'stocks', valueMinor: 900_000 });
        await addBalance(owner, { group: 'real_estate_funds', valueMinor: 1_100_000 });

        const missingSplit = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(missingSplit.status).toBe(422);
        expect(missingSplit.body.type).toBe('contribution.missing_split');

        await saveSplit(owner);

        const badSum = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 100_000 }]
        });
        expect(badSum.status).toBe(422);
        expect(badSum.body.type).toBe('contribution.allocations_amount_mismatch');

        const uncertain = await addBalance(owner, { group: 'crypto', valueMinor: 10_000, uncertain: true });
        const blocked = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL + 10_000,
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
            totalBeforeMinor: PROTOTYPE_TOTAL,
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
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [
                { group: 'fixed_income', amountMinor: 42_626 },
                { group: 'stocks', amountMinor: 857_374 }
            ]
        });
        expect(staleSplit.status).toBe(409);
        expect(staleSplit.body.type).toBe('contribution.plan_changed');
        expect((await readUnified(splitChanged)).totalMinor).toBe(PROTOTYPE_TOTAL);

        const portfolioChanged = await harness.signUp('reg-portfolio-changed');
        await seedPrototypePortfolio(portfolioChanged);
        await addBalance(portfolioChanged, { group: 'stocks', valueMinor: 1_500_000 });
        const stalePortfolio = await harness.call<ProblemBody>(portfolioChanged.token, 'POST', REGISTER_PATH, {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(stalePortfolio.status).toBe(409);
        expect(stalePortfolio.body.type).toBe('contribution.plan_changed');

        const twoTabs = await harness.signUp('reg-two-tabs-same-split');
        await addBalance(twoTabs, { group: 'fixed_income', valueMinor: 100_000 });
        await saveSplit(twoTabs, HALF_SPLIT);
        const [tabA, tabB] = await Promise.all([
            harness.call<RegisterGroupContributionResponse | ProblemBody>(twoTabs.token, 'POST', REGISTER_PATH, {
                requestId: IdUtil.newId(),
                amountMinor: 10_000,
                totalBeforeMinor: 100_000,
                allocations: [{ group: 'stocks', amountMinor: 10_000 }]
            }),
            harness.call<RegisterGroupContributionResponse | ProblemBody>(twoTabs.token, 'POST', REGISTER_PATH, {
                requestId: IdUtil.newId(),
                amountMinor: 10_000,
                totalBeforeMinor: 100_000,
                allocations: [{ group: 'stocks', amountMinor: 10_000 }]
            })
        ]);
        expect([tabA.status, tabB.status].sort((left, right) => left - right)).toEqual([200, 409]);
        const failed = tabA.status === 409 ? (tabA.body as ProblemBody) : (tabB.body as ProblemBody);
        expect(failed.type).toBe('contribution.plan_changed');
        expect((await readUnified(twoTabs)).totalMinor).toBe(110_000);
    });

    it('garante idempotência no banco em dois toques simultâneos, correção do saldo, datas e repetição depois de desfazer', async () => {
        const owner = await harness.signUp('reg-idempotency');
        await seedPrototypePortfolio(owner);
        const requestId = IdUtil.newId();
        const payload = {
            requestId,
            amountMinor: 900_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [
                { group: 'stocks', amountMinor: 857_374 },
                { group: 'fixed_income', amountMinor: 42_626 }
            ]
        };

        const [tapA, tapB] = await Promise.all([registerContribution(owner, payload), registerContribution(owner, payload)]);
        expect(tapB).toEqual(tapA);
        expect((await readUnified(owner)).totalMinor).toBe(7_140_000);

        const diffAmount = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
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

        const [undoA, undoB] = await Promise.all([undoBatch(owner, tapA), undoBatch(owner, tapA)]);
        expect(undoA.revertedIds.length + undoB.revertedIds.length).toBe(2);
        expect((await readUnified(owner)).totalMinor).toBe(PROTOTYPE_TOTAL);

        const repeatAfterUndo = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, payload);
        expect(repeatAfterUndo.status).toBe(409);
        expect(repeatAfterUndo.body.type).toBe('contribution.request_already_used');

        const diffAfterUndo = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(diffAfterUndo.status).toBe(409);
        expect(diffAfterUndo.body.type).toBe('contribution.request_id_conflict');
        expect((await readUnified(owner)).totalMinor).toBe(PROTOTYPE_TOTAL);

        const correctedRequestId = IdUtil.newId();
        const single = await registerContribution(owner, {
            requestId: correctedRequestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        const edited = await harness.call<BalanceWrite>(owner.token, 'PATCH', `${BALANCES_PATH}/${single.balanceIds[0]!}`, {
            valueMinor: 120_000,
            bank: 'Banco Corrigido'
        });
        expect(edited.status).toBe(200);
        const repeatAfterCorrection = await harness.call<ProblemBody>(owner.token, 'POST', REGISTER_PATH, {
            requestId: correctedRequestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(repeatAfterCorrection.status).toBe(409);
        expect(repeatAfterCorrection.body.type).toBe('contribution.request_already_used');
        expect((await listBalances(owner)).find((item) => item.id === single.balanceIds[0])?.bank).toBe('Banco Corrigido');

        const pastOwner = await harness.signUp('reg-past-date');
        await seedPrototypePortfolio(pastOwner);
        const pastRequestId = IdUtil.newId();
        await registerContribution(pastOwner, {
            requestId: pastRequestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }],
            valueDate: '2026-10-02'
        });
        const omittedDateRepeat = await harness.call<ProblemBody>(pastOwner.token, 'POST', REGISTER_PATH, {
            requestId: pastRequestId,
            amountMinor: 120_000,
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        });
        expect(omittedDateRepeat.status).toBe(409);
        expect(omittedDateRepeat.body.type).toBe('contribution.request_id_conflict');
    });

    it('exige sessão, bloqueia viewer, isola empresas e mantém exportação e exclusão em cascata dos saldos', async () => {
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
            totalBeforeMinor: PROTOTYPE_TOTAL,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }]
        };

        expect((await harness.call(null, 'POST', REGISTER_PATH, body)).status).toBe(401);
        expect((await harness.call(viewer.token, 'POST', REGISTER_PATH, body)).status).toBe(403);

        const mine = await registerContribution(editor, body);
        const theirs = await registerContribution(other, body);
        expect(theirs.balanceIds).not.toEqual(mine.balanceIds);
        expect(await undoBatch(other, mine)).toEqual({ revertedIds: [], skippedIds: mine.balanceIds });
        expect((await readUnified(owner)).totalMinor).toBe(6_360_000);

        const exported = await harness.call<{ sections: { 'investment-balances': { balances: InvestmentBalance[] } } }>(
            owner.token,
            'GET',
            '/account/export'
        );
        expect(exported.status).toBe(200);
        expect(exported.body.sections['investment-balances'].balances.some((item) => item.id === mine.balanceIds[0])).toBe(true);

        const deleted = await harness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email });
        expect(deleted.status).toBe(204);
        const remaining = await harness.pg.query(
            'SELECT id FROM "InvestmentBalances" WHERE "companyId" = $1 UNION ALL SELECT id FROM "InvestmentBalanceChanges" WHERE "companyId" = $1',
            [owner.company.id]
        );
        expect(remaining.rows).toEqual([]);
        expect((await readUnified(other)).totalMinor).toBe(6_360_000);
    });
});

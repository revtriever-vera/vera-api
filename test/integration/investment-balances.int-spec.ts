import { Workbook } from 'exceljs';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountEmptinessService } from '../../src/modules/identity/services/account-emptiness.service';
import { InvestmentBalancesAccountExporter } from '../../src/modules/investment-balances/services/investment-balances-account.exporter';
import {
    BalanceRemoval,
    BalanceUndoResult,
    BalanceWrite,
    GroupTotalWrite,
    InvestmentBalance,
    InvestmentBalancesService,
    UndoBalanceDto
} from '../../src/modules/investment-balances/services/investment-balances.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { CapturingPublisher } from './support/queue';

const PATH = '/investment-balances';
const STOCKS = { group: 'stocks', valueMinor: 900_000, valueDate: '2026-10-02' } as const;

describe('investment balances', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('investment_balances', new CapturingPublisher());
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function add(account: Account, fields: Record<string, unknown> = {}): Promise<BalanceWrite> {
        const result = await harness.call<BalanceWrite>(account.token, 'POST', PATH, { ...STOCKS, ...fields });
        expect(result.status).toBe(201);
        return result.body;
    }

    async function total(account: Account, valueMinor: number): Promise<GroupTotalWrite> {
        const result = await harness.call<GroupTotalWrite>(account.token, 'PUT', `${PATH}/total`, { group: 'stocks', valueMinor });
        expect(result.status).toBe(200);
        return result.body;
    }

    async function list(account: Account): Promise<InvestmentBalance[]> {
        const result = await harness.call<InvestmentBalance[]>(account.token, 'GET', PATH);
        expect(result.status).toBe(200);
        return result.body;
    }

    async function undo(account: Account, input: UndoBalanceDto): Promise<BalanceUndoResult> {
        const result = await harness.call<BalanceUndoResult>(account.token, 'POST', `${PATH}/undo`, input);
        expect(result.status).toBe(200);
        return result.body;
    }

    it('replaces every balance in the group, including a contribution, and restores the full set once', async () => {
        const owner = await harness.signUp('balance-group');
        const original = await add(owner, { name: 'Shares', bank: 'Bank A', product: 'Equities', uncertain: true });
        const other = await add(owner, { group: 'crypto', valueMinor: 50_000 });
        const service = harness.app.get(InvestmentBalancesService);
        const contribution = await harness.inCompany(owner.company.id, async () =>
            service.add({ ...STOCKS, valueMinor: 120_000 }, 'contribution')
        );
        expect(contribution.balance.source).toBe('contribution');

        const replacement = await total(owner, 1_020_000);
        expect(replacement.balance).toMatchObject({
            group: 'stocks',
            valueMinor: 1_020_000,
            currency: 'BRL',
            isGroupTotal: true,
            replaces: null
        });
        expect(replacement.replacedItems.map((item) => item.id).sort()).toEqual([original.balance.id, contribution.balance.id].sort());
        expect(await list(owner)).toEqual([other.balance, replacement.balance]);
        const portfolio = await harness.call<{ totalMinor: number }>(owner.token, 'GET', '/portfolio/overview');
        expect(portfolio.body.totalMinor).toBe(0);

        const result = await undo(owner, replacement.undo);
        expect(result.skippedIds).toEqual([]);
        expect(result.revertedIds.sort()).toEqual([replacement.balance.id, original.balance.id, contribution.balance.id].sort());
        expect(await undo(owner, replacement.undo)).toEqual({ revertedIds: [], skippedIds: [] });
        expect(await list(owner)).toEqual([original.balance, other.balance, contribution.balance]);
    });

    it('updates the date and details, preserves omitted fields and protects subsequent corrections', async () => {
        const owner = await harness.signUp('balance-correction');
        const initial = await add(owner, { group: 'fixed_income', name: 'Reserve', bank: 'Bank B', product: 'CDB', uncertain: true });
        const path = `${PATH}/${initial.balance.id}`;
        const edited = { valueMinor: 123_456, valueDate: '2026-10-04', bank: null, uncertain: false };
        const first = await harness.call<BalanceWrite>(owner.token, 'PATCH', path, edited);
        expect(first.status).toBe(200);
        expect(first.body.balance).toEqual({ ...initial.balance, ...edited });
        const timezone = 'Pacific/Kiritimati';
        await harness.pg.query('UPDATE "Companies" SET timezone = $1 WHERE id = $2', [timezone, owner.company.id]);
        const details = { valueMinor: 0, name: 'Savings', bank: 'Bank A', product: null, uncertain: true };
        const second = await harness.call<BalanceWrite>(owner.token, 'PATCH', path, details);
        expect(second.status).toBe(200);
        expect(second.body.balance).toEqual({ ...first.body.balance, ...details, valueDate: DateUtil.localDateIn(timezone) });

        expect(await undo(owner, first.body.undo)).toEqual({ revertedIds: [], skippedIds: [initial.balance.id] });
        expect(await list(owner)).toEqual([second.body.balance]);
        expect(await undo(owner, second.body.undo)).toEqual({ revertedIds: [initial.balance.id], skippedIds: [] });
        expect(await list(owner)).toEqual([first.body.balance]);
        expect(await undo(owner, initial.undo)).toEqual({ revertedIds: [], skippedIds: [initial.balance.id] });
    });

    it('keeps the original value when the same correction is sent twice and clears uncertainty by default', async () => {
        const owner = await harness.signUp('balance-repeat-correct');
        const initial = await add(owner, { group: 'fixed_income', name: 'Reserve', uncertain: true });
        const path = `${PATH}/${initial.balance.id}`;
        const payload = { valueMinor: 1_250_000, valueDate: '2026-10-04' };

        const first = await harness.call<BalanceWrite>(owner.token, 'PATCH', path, payload);
        const second = await harness.call<BalanceWrite>(owner.token, 'PATCH', path, payload);

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(first.body.balance.uncertain).toBe(false);
        expect(second.body.undo).toEqual(first.body.undo);
        expect(await undo(owner, second.body.undo)).toEqual({ revertedIds: [initial.balance.id], skippedIds: [] });
        expect(await list(owner)).toEqual([initial.balance]);
    });

    it('refuses a balance date after today in the company timezone across all write endpoints', async () => {
        const owner = await harness.signUp('balance-future-date');
        const timezone = 'Pacific/Kiritimati';
        await harness.pg.query('UPDATE "Companies" SET timezone = $1 WHERE id = $2', [timezone, owner.company.id]);
        const today = DateUtil.localDateIn(timezone);
        const tomorrow = DateUtil.shiftIsoDate(today, 1);
        const existing = await add(owner, { valueDate: today });

        const postFuture = await harness.call<{ type: string }>(owner.token, 'POST', PATH, { ...STOCKS, valueDate: tomorrow });
        const totalFuture = await harness.call<{ type: string }>(owner.token, 'PUT', `${PATH}/total`, {
            group: 'stocks',
            valueMinor: 500_000,
            valueDate: tomorrow
        });
        const patchFuture = await harness.call<{ type: string }>(owner.token, 'PATCH', `${PATH}/${existing.balance.id}`, {
            valueMinor: 500_000,
            valueDate: tomorrow
        });

        expect(postFuture.status).toBe(422);
        expect(postFuture.body.type).toBe('investment_balances.date_in_future');
        expect(totalFuture.status).toBe(422);
        expect(totalFuture.body.type).toBe('investment_balances.date_in_future');
        expect(patchFuture.status).toBe(422);
        expect(patchFuture.body.type).toBe('investment_balances.date_in_future');
        expect(await list(owner)).toEqual([existing.balance]);
    });

    it('exports the requested company via @AsCompany even from another tenant context', async () => {
        const first = await harness.signUp('balance-exporter-a');
        const second = await harness.signUp('balance-exporter-b');
        await add(first, { name: 'First' });
        const secondBalance = await add(second, { name: 'Second' });
        const exporter = harness.app.get(InvestmentBalancesAccountExporter, { strict: false });

        const exported = await harness.inCompany(first.company.id, async () => exporter.exportAll(second.company.id));

        expect(exported.balances).toEqual([secondBalance.balance]);
    });

    it('undoes creation and removal and keeps the last undo available after a failed write', async () => {
        const owner = await harness.signUp('balance-remove');
        const first = await add(owner, { group: 'international' });
        expect(await undo(owner, first.undo)).toEqual({ revertedIds: [first.balance.id], skippedIds: [] });
        const next = await add(owner, { group: 'real_estate_funds' });
        const path = `${PATH}/${next.balance.id}`;
        const removed = await harness.call<BalanceRemoval>(owner.token, 'DELETE', path);
        expect(removed.status).toBe(200);
        expect(await list(owner)).toEqual([]);
        expect((await harness.call(owner.token, 'DELETE', path)).status).toBe(404);
        const results = await Promise.all([undo(owner, removed.body.undo), undo(owner, removed.body.undo)]);
        expect(results.flatMap((result) => result.revertedIds)).toEqual([next.balance.id]);
        expect(await list(owner)).toEqual([next.balance]);
    });

    it('serializes concurrent totals even for a previously empty company', async () => {
        const owner = await harness.signUp('balance-race');
        const writes = await Promise.all([total(owner, 100_000), total(owner, 200_000)]);
        const active = await list(owner);
        expect(active).toHaveLength(1);
        const current = writes.find((write) => write.balance.id === active[0]?.id)!;
        const previous = writes.find((write) => write.balance.id !== current.balance.id)!;
        expect(await undo(owner, previous.undo)).toEqual({ revertedIds: [], skippedIds: [previous.balance.id] });
        await undo(owner, current.undo);
        expect(await list(owner)).toEqual([previous.balance]);
    });

    it('keeps a changed row and restores the other rows in the batch', async () => {
        const owner = await harness.signUp('balance-partial');
        const changed = await add(owner);
        const unchanged = await add(owner);
        const replacement = await total(owner, 100_000);
        await harness.pg.query(
            'UPDATE "InvestmentBalances" SET "changeId" = gen_random_uuid(), "deletedAt" = NULL, "valueMinor" = 99 WHERE "companyId" = $1 AND id = $2',
            [owner.company.id, changed.balance.id]
        );

        const result = await undo(owner, replacement.undo);
        expect(result.skippedIds).toEqual([changed.balance.id]);
        expect(result.revertedIds.sort()).toEqual([replacement.balance.id, unchanged.balance.id].sort());
        expect(await list(owner)).toEqual([{ ...changed.balance, valueMinor: 99 }, unchanged.balance]);
    });

    it('requires a session, restricts writes to editors and isolates every operation by company', async () => {
        const owner = await harness.signUp('balance-roles');
        const viewer = await asRole(harness, owner, 'viewer');
        const editor = await asRole(harness, owner, 'editor');
        const other = await harness.signUp('balance-foreign');
        const mine = await add(editor);
        const theirs = await total(other, 700);
        const path = `${PATH}/${mine.balance.id}`;

        expect((await harness.call(null, 'GET', PATH)).status).toBe(401);
        expect(await list(viewer)).toEqual([mine.balance]);
        expect((await harness.call(viewer.token, 'POST', PATH, STOCKS)).status).toBe(403);
        expect((await harness.call(viewer.token, 'PUT', `${PATH}/total`, STOCKS)).status).toBe(403);
        expect((await harness.call(viewer.token, 'PATCH', path, { valueMinor: 1 })).status).toBe(403);
        expect((await harness.call(viewer.token, 'DELETE', path)).status).toBe(403);
        expect((await harness.call(viewer.token, 'POST', `${PATH}/undo`, mine.undo)).status).toBe(403);
        expect((await harness.call(other.token, 'PATCH', path, { valueMinor: 1 })).status).toBe(404);
        expect((await harness.call(other.token, 'DELETE', path)).status).toBe(404);
        expect(await undo(other, mine.undo)).toEqual({ revertedIds: [], skippedIds: [mine.balance.id] });
        expect(await list(other)).toEqual([theirs.balance]);
        expect(await list(owner)).toEqual([mine.balance]);
        await undo(other, theirs.undo);
        expect(await list(other)).toEqual([]);
    });

    it('rejects malformed money, groups, dates, tenant overrides and forged origins before any write', async () => {
        const owner = await harness.signUp('balance-invalid');
        for (const invalid of [
            { valueMinor: -1 },
            { valueMinor: 0.5 },
            { valueMinor: Number.MAX_SAFE_INTEGER + 1 },
            { group: 'other' },
            { valueDate: '2026-02-30' },
            { name: ' ' },
            { bank: 'Bank\u0000' },
            { companyId: owner.company.id },
            { source: 'contribution' },
            { isGroupTotal: true }
        ]) {
            expect((await harness.call(owner.token, 'POST', PATH, { ...STOCKS, ...invalid })).status).toBe(400);
        }
        expect(await list(owner)).toEqual([]);
    });

    it('exports only active balances, protects spreadsheet cells and cascades deletion through the undo data', async () => {
        const owner = await harness.signUp('balance-export');
        const other = await harness.signUp('balance-export-foreign');
        const foreign = await add(other, { name: 'Private' });
        const past = await add(owner, { name: 'Removed' });
        await harness.call(owner.token, 'DELETE', `${PATH}/${past.balance.id}`);
        const initial = await add(owner, { name: '=Test', bank: '+Bank', product: 'Shares', uncertain: true });
        const current = await harness.call<BalanceWrite>(owner.token, 'PATCH', `${PATH}/${initial.balance.id}`, {
            valueMinor: 900_001,
            valueDate: '2026-10-03'
        });
        expect(current.body.balance.uncertain).toBe(false);
        const emptiness = harness.app.get(AccountEmptinessService);
        expect(await harness.inCompany(owner.company.id, async () => emptiness.isEmpty(owner.company.id))).toBe(false);
        const json = await harness.call<{ sections: Record<string, unknown> }>(owner.token, 'GET', '/account/export');
        expect(json.body.sections['investment-balances']).toEqual({
            balances: [current.body.balance],
            pendingChange: {
                balanceId: initial.balance.id,
                kind: 'correct',
                previous: {
                    name: '=Test',
                    bank: '+Bank',
                    product: 'Shares',
                    uncertain: true,
                    valueMinor: 900_000,
                    valueDate: STOCKS.valueDate
                }
            }
        });
        const file = await harness.callRaw(owner.token, '/account/export/spreadsheets');
        const zip = await JSZip.loadAsync(file.bytes);
        const workbook = new Workbook();
        const bytes = await zip.file('carteira.xlsx')!.async('nodebuffer');
        await workbook.xlsx.load(bytes as unknown as Parameters<Workbook['xlsx']['load']>[0]);
        const sheet = workbook.getWorksheet('Saldos informados')!;
        expect(sheet.rowCount).toBe(2);
        expect(sheet.getCell('A2').value).toBe("'=Test");
        expect(sheet.getCell('C2').value).toBe("'+Bank");
        expect(sheet.getCell('E2').value).toBe(9000.01);

        const deleted = await harness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email });
        expect(deleted.status).toBe(204);
        const remaining = await harness.pg.query(
            'SELECT id FROM "InvestmentBalances" WHERE "companyId" = $1 UNION ALL SELECT id FROM "InvestmentBalanceChanges" WHERE "companyId" = $1',
            [owner.company.id]
        );
        expect(remaining.rows).toEqual([]);
        expect(await list(other)).toEqual([foreign.balance]);
        expect((await undo(other, foreign.undo)).revertedIds).toEqual([foreign.balance.id]);
    });

    it('records a batch under one undo, reverts all items together, skips modified rows and handles superseded batches', async () => {
        const owner = await harness.signUp('balance-batch-undo');
        const service = harness.app.get(InvestmentBalancesService);
        const batch = await harness.inCompany(owner.company.id, async () =>
            service.addBatch(
                [
                    { group: 'fixed_income', valueMinor: 42_626, valueDate: '2026-10-02' },
                    { group: 'stocks', valueMinor: 857_374, valueDate: '2026-10-02' }
                ],
                'contribution'
            )
        );
        expect(batch.balances.map((item) => [item.group, item.valueMinor, item.source])).toEqual([
            ['fixed_income', 42_626, 'contribution'],
            ['stocks', 857_374, 'contribution']
        ]);
        const ordered = [...batch.balances].sort((left, right) => left.id.localeCompare(right.id));
        expect(batch.undo.balanceIds).toEqual(batch.balances.map((item) => item.id));
        expect(await list(owner)).toEqual(ordered);

        const exported = await harness.call<{ sections: Record<string, unknown> }>(owner.token, 'GET', '/account/export');
        expect(exported.body.sections['investment-balances']).toEqual({
            balances: ordered,
            pendingChange: {
                balanceId: batch.undo.balanceIds[0],
                kind: 'insert',
                replacedIds: [],
                balanceIds: batch.undo.balanceIds
            }
        });

        const reverted = await undo(owner, batch.undo);
        expect(reverted.skippedIds).toEqual([]);
        expect(reverted.revertedIds.sort()).toEqual([...batch.undo.balanceIds].sort());
        expect(await list(owner)).toEqual([]);
        expect(await undo(owner, batch.undo)).toEqual({ revertedIds: [], skippedIds: [] });

        const partialBatch = await harness.inCompany(owner.company.id, async () =>
            service.addBatch(
                [
                    { group: 'fixed_income', valueMinor: 42_626, valueDate: '2026-10-02' },
                    { group: 'stocks', valueMinor: 857_374, valueDate: '2026-10-02' }
                ],
                'contribution'
            )
        );
        const modifiedId = partialBatch.balances[0]!.id;
        const untouchedId = partialBatch.balances[1]!.id;
        await harness.pg.query(
            'UPDATE "InvestmentBalances" SET "changeId" = gen_random_uuid(), "valueMinor" = 50000 WHERE "companyId" = $1 AND id = $2',
            [owner.company.id, modifiedId]
        );
        expect(await undo(owner, partialBatch.undo)).toEqual({
            revertedIds: [untouchedId],
            skippedIds: [modifiedId]
        });
        expect(await list(owner)).toEqual([{ ...partialBatch.balances[0]!, valueMinor: 50_000 }]);

        const supersededBatch = await harness.inCompany(owner.company.id, async () =>
            service.addBatch(
                [
                    { group: 'fixed_income', valueMinor: 42_626, valueDate: '2026-10-02' },
                    { group: 'stocks', valueMinor: 857_374, valueDate: '2026-10-02' }
                ],
                'contribution'
            )
        );
        await add(owner, { group: 'crypto', valueMinor: 10_000 });
        expect(await undo(owner, supersededBatch.undo)).toEqual({
            revertedIds: [],
            skippedIds: supersededBatch.undo.balanceIds
        });
    });
});

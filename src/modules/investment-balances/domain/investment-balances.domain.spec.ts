import { describe, expect, it, vi } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalanceChangesRepository } from '../repositories/investment-balance-changes.repository';
import { BalanceBatchEntry, InvestmentBalancesRepository } from '../repositories/investment-balances.repository';
import { BalanceInverse } from '../validation/investment-balances.schemas';
import { InvestmentBalancesDomain, resolveBalanceDate } from './investment-balances.domain';
import {
    InvestmentBalanceDateInFutureError,
    InvestmentBalanceEmptyBatchError,
    InvestmentBalanceGroupTotalActiveError
} from './investment-balances.errors';
import { BalanceRow } from './investment-balances.types';

function makeRow(overrides: Partial<BalanceRow> = {}): BalanceRow {
    const now = new Date('2026-10-02T12:00:00Z');
    return {
        id: IdUtil.newId(),
        companyId: IdUtil.newId(),
        changeId: IdUtil.newId(),
        group: 'stocks',
        name: 'Shares',
        bank: 'Bank A',
        product: 'Equities',
        valueMinor: '900000',
        valueDate: new Date(2026, 9, 2),
        source: 'manual',
        isGroupTotal: false,
        uncertain: true,
        replacesKind: null,
        replacesId: null,
        replacesQuantity: null,
        replacesAveragePrice: null,
        replacesAppliedMinor: null,
        replacesAppliedAt: null,
        replacesCurrency: null,
        requestId: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        ...overrides
    };
}

function undoCase(inverse: BalanceInverse | null) {
    const undo = { changeId: IdUtil.newId(), balanceId: IdUtil.newId() };
    const id = IdUtil.newId();
    const reverseWrite = vi.fn().mockResolvedValue(true);
    const discardBatch = vi.fn().mockResolvedValue([undo.balanceId]);
    const restore = vi.fn().mockResolvedValue([]);
    const consume = vi.fn().mockResolvedValue(undefined);
    const lockCompany = vi.fn().mockResolvedValue(undefined);
    const lockByChangeId = vi.fn().mockResolvedValue({ id, ...undo, inverse });
    const domain = new InvestmentBalancesDomain(
        { reverseWrite, discardBatch, restore } as unknown as InvestmentBalancesRepository,
        { lockCompany, lockByChangeId, consume } as unknown as InvestmentBalanceChangesRepository
    );
    return { domain, undo, id, reverseWrite, discardBatch, restore, consume, lockCompany };
}

describe('resolveBalanceDate', () => {
    it('defaults to today and accepts today or earlier dates', () => {
        expect(resolveBalanceDate(undefined, '2027-01-02')).toBe('2027-01-02');
        expect(resolveBalanceDate('2027-01-02', '2027-01-02')).toBe('2027-01-02');
        expect(resolveBalanceDate('2026-12-31', '2027-01-02')).toBe('2026-12-31');
    });

    it('rejects a balance date after today in the company timezone', () => {
        expect(() => resolveBalanceDate('2027-01-03', '2027-01-02')).toThrow(InvestmentBalanceDateInFutureError);
    });
});

describe('InvestmentBalancesDomain', () => {
    it('restores only unchanged balances and reports the ones skipped by the revision check', async () => {
        const first = IdUtil.newId();
        const updated = IdUtil.newId();
        const fixture = undoCase({ kind: 'insert', replacedIds: [first, updated] });
        fixture.restore.mockResolvedValue([first]);

        const result = await fixture.domain.undo(fixture.undo);

        expect(fixture.lockCompany).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ revertedIds: [fixture.undo.balanceId, first], skippedIds: [updated] });
        expect(fixture.restore).toHaveBeenCalledWith([first, updated], fixture.undo.changeId);
        expect(fixture.consume).toHaveBeenCalledWith(fixture.id);
    });

    it('does not restore covered amounts alongside a total that has since changed', async () => {
        const fixture = undoCase({ kind: 'insert', replacedIds: [IdUtil.newId()] });
        fixture.discardBatch.mockResolvedValue([]);

        expect(await fixture.domain.undo(fixture.undo)).toEqual({ revertedIds: [], skippedIds: [fixture.undo.balanceId] });
        expect(fixture.restore).not.toHaveBeenCalled();
    });

    it('does not restore a removed balance that no longer belongs to that change', async () => {
        const fixture = undoCase({ kind: 'remove' });

        expect(await fixture.domain.undo(fixture.undo)).toEqual({ revertedIds: [], skippedIds: [fixture.undo.balanceId] });
        expect(fixture.restore).toHaveBeenCalledWith([fixture.undo.balanceId], fixture.undo.changeId);
        expect(fixture.reverseWrite).not.toHaveBeenCalled();
    });

    it('leaves the database untouched when the action has already been undone', async () => {
        const fixture = undoCase(null);

        expect(await fixture.domain.undo(fixture.undo)).toEqual({ revertedIds: [], skippedIds: [] });
        expect(fixture.reverseWrite).not.toHaveBeenCalled();
        expect(fixture.restore).not.toHaveBeenCalled();
        expect(fixture.consume).not.toHaveBeenCalled();
    });

    it('restores previousGroup and previousSnapshot when undoing a replacement correction', async () => {
        const fixture = undoCase({
            kind: 'correct',
            previous: {
                name: null,
                bank: null,
                product: null,
                uncertain: false,
                valueMinor: 3_000_000,
                valueDate: '2026-10-02'
            },
            previousGroup: 'stocks',
            previousSnapshot: { kind: 'position', quantity: '1000', averagePrice: '28' }
        });

        await fixture.domain.undo(fixture.undo);

        expect(fixture.reverseWrite).toHaveBeenCalledWith(
            expect.objectContaining(fixture.undo),
            expect.objectContaining({
                group: 'stocks',
                valueMinor: 3_000_000,
                replacesQuantity: '1000',
                replacesAveragePrice: '28',
                replacesAppliedMinor: null
            })
        );
    });

    it('clears uncertain on a new value unless uncertain is explicitly kept', async () => {
        const current = makeRow({ uncertain: true });
        const updated = makeRow({ ...current, valueMinor: '950000', uncertain: false });
        const findById = vi.fn().mockResolvedValue(current);
        const update = vi.fn().mockResolvedValue(updated);
        const lockCompany = vi.fn().mockResolvedValue(undefined);
        const begin = vi.fn().mockResolvedValue(undefined);
        const save = vi.fn().mockResolvedValue(undefined);
        const domain = new InvestmentBalancesDomain(
            { findById, update } as unknown as InvestmentBalancesRepository,
            { lockCompany, begin, save } as unknown as InvestmentBalanceChangesRepository
        );

        const result = await domain.correct(current.id, { valueMinor: 950_000 }, '2026-10-02');

        expect(result.balance.uncertain).toBe(false);
        expect(update).toHaveBeenCalledWith(
            current.id,
            expect.objectContaining({ valueMinor: 950_000, uncertain: false, valueDate: '2026-10-02' })
        );
        expect(save).toHaveBeenCalledWith(
            result.undo,
            expect.objectContaining({ kind: 'correct', previous: expect.objectContaining({ uncertain: true, valueMinor: 900_000 }) })
        );
    });

    it('preserves the original undo when the exact same correction is sent twice or repeated by PATCH right after POST', async () => {
        const current = makeRow({ valueMinor: '950000', uncertain: false });
        const pendingInsert = {
            id: IdUtil.newId(),
            companyId: current.companyId,
            balanceId: current.id,
            changeId: current.changeId,
            inverse: { kind: 'insert', replacedIds: [] }
        };
        const findById = vi.fn().mockResolvedValue(current);
        const update = vi.fn();
        const begin = vi.fn();
        const save = vi.fn();
        const domain = new InvestmentBalancesDomain(
            { findById, update } as unknown as InvestmentBalancesRepository,
            { lockCompany: vi.fn().mockResolvedValue(pendingInsert), begin, save } as unknown as InvestmentBalanceChangesRepository
        );

        const result = await domain.correct(current.id, { valueMinor: 950_000 }, '2026-10-02');

        expect(result.undo).toEqual({ balanceId: current.id, changeId: current.changeId });
        expect(begin).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it('refuses replacing an individual holding when a group total is already active in that group', async () => {
        const targetId = IdUtil.newId();
        const domain = new InvestmentBalancesDomain(
            {
                findByReplaces: vi.fn().mockResolvedValue(null),
                hasGroupTotal: vi.fn().mockResolvedValue(true)
            } as unknown as InvestmentBalancesRepository,
            { lockCompany: vi.fn().mockResolvedValue(undefined) } as unknown as InvestmentBalanceChangesRepository
        );

        await expect(
            domain.replaceHolding(
                {
                    group: 'stocks',
                    valueMinor: 3_000_000,
                    replaces: { kind: 'position', id: targetId },
                    snapshot: { kind: 'position', quantity: '1000', averagePrice: null }
                },
                '2027-01-02',
                'manual'
            )
        ).rejects.toBeInstanceOf(InvestmentBalanceGroupTotalActiveError);
    });

    it('keeps the original insert undo when the exact same holding replacement is repeated by POST or PATCH', async () => {
        const targetId = IdUtil.newId();
        const existing = makeRow({
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            valueMinor: '3000000',
            replacesKind: 'position',
            replacesId: targetId,
            replacesQuantity: '1000.0000000000',
            replacesAveragePrice: null
        });
        const pending = {
            id: IdUtil.newId(),
            companyId: existing.companyId,
            balanceId: existing.id,
            changeId: existing.changeId,
            inverse: { kind: 'insert', replacedIds: [] }
        };
        const update = vi.fn();
        const domain = new InvestmentBalancesDomain(
            {
                hasGroupTotal: vi.fn().mockResolvedValue(false),
                findByReplaces: vi.fn().mockResolvedValue(existing),
                findById: vi.fn().mockResolvedValue(existing),
                update
            } as unknown as InvestmentBalancesRepository,
            { lockCompany: vi.fn().mockResolvedValue(pending) } as unknown as InvestmentBalanceChangesRepository
        );
        const snapshot = { kind: 'position' as const, quantity: '1000', averagePrice: null };

        const postRepeat = await domain.replaceHolding(
            { group: 'stocks', valueMinor: 3_000_000, replaces: { kind: 'position', id: targetId }, snapshot },
            '2026-10-02',
            'manual'
        );
        const patchRepeat = await domain.correctReplacement(existing.id, { valueMinor: 3_000_000 }, '2026-10-02', 'stocks', snapshot);

        expect(postRepeat.undo).toEqual({ balanceId: existing.id, changeId: existing.changeId });
        expect(patchRepeat.undo).toEqual({ balanceId: existing.id, changeId: existing.changeId });
        expect(update).not.toHaveBeenCalled();
    });

    it('retires a stale override row and inserts a fresh one when re-overriding after the holding changed', async () => {
        const targetId = IdUtil.newId();
        const stale = makeRow({
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            valueMinor: '3000000',
            replacesKind: 'position',
            replacesId: targetId,
            replacesQuantity: '1000.0000000000',
            replacesAveragePrice: null
        });
        const inserted = makeRow({
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            valueMinor: '4500000',
            replacesKind: 'position',
            replacesId: targetId,
            replacesQuantity: '1500.0000000000',
            replacesAveragePrice: '28.00000000'
        });
        const retireStale = vi.fn().mockResolvedValue(undefined);
        const insert = vi.fn().mockResolvedValue(inserted);
        const save = vi.fn().mockResolvedValue(undefined);
        const domain = new InvestmentBalancesDomain(
            {
                hasGroupTotal: vi.fn().mockResolvedValue(false),
                findByReplaces: vi.fn().mockResolvedValue(stale),
                retireStale,
                insert
            } as unknown as InvestmentBalancesRepository,
            {
                lockCompany: vi.fn().mockResolvedValue(undefined),
                begin: vi.fn().mockResolvedValue(undefined),
                save
            } as unknown as InvestmentBalanceChangesRepository
        );

        const result = await domain.replaceHolding(
            {
                group: 'stocks',
                valueMinor: 4_500_000,
                replaces: { kind: 'position', id: targetId },
                snapshot: { kind: 'position', quantity: '1500', averagePrice: '28' }
            },
            '2026-10-02',
            'manual'
        );

        expect(retireStale).toHaveBeenCalledWith(stale.id);
        expect(insert).toHaveBeenCalledWith(
            expect.any(Object),
            expect.objectContaining({ replacesQuantity: '1500', replacesAveragePrice: '28', valueMinor: 4_500_000 })
        );
        expect(save).toHaveBeenCalledWith(result.undo, { kind: 'insert', replacedIds: [] });
    });

    it('supersedes only balances whose current group matches when setting a group total', async () => {
        const movedPositionId = IdUtil.newId();
        const stalePositionId = IdUtil.newId();
        const movedOverride = makeRow({
            group: 'stocks',
            replacesKind: 'position',
            replacesId: movedPositionId,
            replacesQuantity: '1000',
            replacesAveragePrice: null
        });
        const staleOverride = makeRow({
            group: 'fixed_income',
            replacesKind: 'position',
            replacesId: stalePositionId,
            replacesQuantity: '1000',
            replacesAveragePrice: null
        });
        const freeRf = makeRow({ group: 'fixed_income' });
        const freeStocks = makeRow({ group: 'stocks' });
        const totalRow = makeRow({ group: 'fixed_income', isGroupTotal: true, valueMinor: '5000000' });
        const replaceByIds = vi.fn().mockResolvedValue([movedOverride, freeRf]);
        const domain = new InvestmentBalancesDomain(
            {
                list: vi.fn().mockResolvedValue([movedOverride, staleOverride, freeRf, freeStocks]),
                replaceByIds,
                insert: vi.fn().mockResolvedValue(totalRow)
            } as unknown as InvestmentBalancesRepository,
            {
                lockCompany: vi.fn().mockResolvedValue(undefined),
                begin: vi.fn().mockResolvedValue(undefined),
                save: vi.fn().mockResolvedValue(undefined)
            } as unknown as InvestmentBalanceChangesRepository
        );

        await domain.setGroupTotal({ group: 'fixed_income', valueMinor: 5_000_000 }, '2026-10-02', 'manual', [
            { kind: 'position', id: movedPositionId, snapshot: { kind: 'position', quantity: '1000', averagePrice: null } },
            { kind: 'position', id: stalePositionId, snapshot: { kind: 'position', quantity: '1500', averagePrice: null } }
        ]);

        expect(replaceByIds).toHaveBeenCalledWith([movedOverride.id, freeRf.id], expect.any(String));
    });

    it('reuses the pending group total when the exact same group total is resent without intervening changes', async () => {
        const replaced = makeRow({ group: 'stocks', valueMinor: '500000', deletedAt: new Date('2026-10-02T12:00:00Z') });
        const currentTotal = makeRow({
            group: 'stocks',
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            isGroupTotal: true,
            valueMinor: '4000000'
        });
        const pending = {
            id: IdUtil.newId(),
            companyId: currentTotal.companyId,
            balanceId: currentTotal.id,
            changeId: currentTotal.changeId,
            inverse: { kind: 'insert', replacedIds: [replaced.id] }
        };
        const replaceByIds = vi.fn();
        const insert = vi.fn();
        const begin = vi.fn();
        const findByIdsWithDeleted = vi.fn().mockResolvedValue([replaced]);
        const domain = new InvestmentBalancesDomain(
            {
                list: vi.fn().mockResolvedValue([currentTotal]),
                findByIdsWithDeleted,
                replaceByIds,
                insert
            } as unknown as InvestmentBalancesRepository,
            {
                lockCompany: vi.fn().mockResolvedValue(pending),
                begin
            } as unknown as InvestmentBalanceChangesRepository
        );

        const result = await domain.setGroupTotal({ group: 'stocks', valueMinor: 4_000_000 }, '2026-10-02', 'manual', []);

        expect(result.undo).toEqual({ balanceId: currentTotal.id, changeId: currentTotal.changeId });
        expect(result.balance.id).toBe(currentTotal.id);
        expect(result.replacedRecords.map((item) => item.balance.id)).toEqual([replaced.id]);
        expect(findByIdsWithDeleted).toHaveBeenCalledWith([replaced.id]);
        expect(begin).not.toHaveBeenCalled();
        expect(replaceByIds).not.toHaveBeenCalled();
        expect(insert).not.toHaveBeenCalled();
    });

    it('inserts a batch of balances under a single changeId with kind insert and rejects an empty batch', async () => {
        const companyId = IdUtil.newId();
        const requestId = IdUtil.newId();
        const lockCompany = vi.fn().mockResolvedValue(undefined);
        const begin = vi.fn().mockResolvedValue(undefined);
        const save = vi.fn().mockResolvedValue(undefined);
        const insertBatch = vi.fn().mockImplementation((entries: readonly BalanceBatchEntry[], changeId: string, reqId: string | null) =>
            Promise.resolve(
                [...entries].reverse().map((entry: BalanceBatchEntry) =>
                    makeRow({
                        id: entry.id,
                        companyId,
                        changeId,
                        requestId: reqId,
                        group: entry.fields.group,
                        name: entry.fields.name,
                        bank: entry.fields.bank,
                        product: entry.fields.product,
                        valueMinor: String(entry.fields.valueMinor),
                        valueDate: new Date(2027, 0, 2),
                        source: entry.fields.source,
                        isGroupTotal: false,
                        uncertain: entry.fields.uncertain
                    })
                )
            )
        );
        const domain = new InvestmentBalancesDomain(
            { insertBatch } as unknown as InvestmentBalancesRepository,
            { lockCompany, begin, save } as unknown as InvestmentBalanceChangesRepository
        );

        await expect(domain.insertBatch([], 'contribution')).rejects.toBeInstanceOf(InvestmentBalanceEmptyBatchError);
        expect(lockCompany).not.toHaveBeenCalled();

        const single = await domain.insertBatch(
            [{ group: 'stocks', valueMinor: 120_000, valueDate: '2027-01-02' }],
            'contribution',
            requestId
        );
        expect(single.undo.changeId).toBe(requestId);
        expect(save).toHaveBeenLastCalledWith(
            { balanceId: single.undo.balanceIds[0], changeId: requestId },
            { kind: 'insert', replacedIds: [] }
        );

        const secondRequestId = IdUtil.newId();
        const written = await domain.insertBatch(
            [
                { group: 'fixed_income', valueMinor: 42_626, valueDate: '2027-01-02' },
                { group: 'stocks', valueMinor: 857_374, valueDate: '2027-01-02' }
            ],
            'contribution',
            secondRequestId
        );

        expect(written.balances.map((item) => [item.group, item.valueMinor, item.source])).toEqual([
            ['fixed_income', 42_626, 'contribution'],
            ['stocks', 857_374, 'contribution']
        ]);
        expect(written.undo.changeId).toBe(secondRequestId);
        expect(written.undo.balanceIds).toEqual(written.balances.map((item) => item.id));
        expect(insertBatch).toHaveBeenLastCalledWith(expect.any(Array), secondRequestId, secondRequestId);
        expect(save).toHaveBeenLastCalledWith(
            { balanceId: written.undo.balanceIds[0], changeId: secondRequestId },
            { kind: 'insert', replacedIds: [], balanceIds: written.undo.balanceIds }
        );

        const withoutRequest = await domain.insertBatch([{ group: 'stocks', valueMinor: 10_000, valueDate: '2027-01-02' }], 'image');
        expect(withoutRequest.undo.changeId).not.toBe(requestId);
        expect(withoutRequest.undo.changeId).not.toBe(secondRequestId);
    });

    it('undoes a batch insert through the same path, skips modified rows and rejects mismatched or superseded undos', async () => {
        const firstId = IdUtil.newId();
        const secondId = IdUtil.newId();
        const changeId = IdUtil.newId();
        const rowId = IdUtil.newId();
        const discardBatch = vi.fn().mockResolvedValue([firstId]);
        const consume = vi.fn().mockResolvedValue(undefined);
        const lockCompany = vi.fn().mockResolvedValue(undefined);
        const lockByChangeId = vi
            .fn()
            .mockResolvedValueOnce({
                id: rowId,
                changeId,
                balanceId: firstId,
                inverse: { kind: 'insert', replacedIds: [], balanceIds: [firstId, secondId] }
            })
            .mockResolvedValueOnce({ id: rowId, changeId, balanceId: firstId, inverse: null })
            .mockResolvedValueOnce(undefined)
            .mockResolvedValueOnce({
                id: rowId,
                changeId,
                balanceId: firstId,
                inverse: { kind: 'insert', replacedIds: [], balanceIds: [firstId, secondId] }
            })
            .mockResolvedValueOnce({
                id: rowId,
                changeId,
                balanceId: firstId,
                inverse: { kind: 'insert', replacedIds: [], balanceIds: [firstId, secondId] }
            });
        const domain = new InvestmentBalancesDomain(
            { discardBatch } as unknown as InvestmentBalancesRepository,
            { lockCompany, lockByChangeId, consume } as unknown as InvestmentBalanceChangesRepository
        );

        expect(await domain.undo({ changeId, balanceIds: [secondId, firstId] })).toEqual({
            revertedIds: [firstId],
            skippedIds: [secondId]
        });
        expect(discardBatch).toHaveBeenCalledWith([firstId, secondId], changeId);
        expect(consume).toHaveBeenCalledWith(rowId);

        expect(await domain.undo({ changeId, balanceIds: [firstId, secondId] })).toEqual({
            revertedIds: [],
            skippedIds: []
        });
        expect(await domain.undo({ changeId, balanceIds: [firstId, secondId] })).toEqual({
            revertedIds: [],
            skippedIds: [firstId, secondId]
        });
        expect(await domain.undo({ changeId, balanceIds: [firstId, firstId] })).toEqual({
            revertedIds: [],
            skippedIds: [firstId, firstId]
        });
        expect(await domain.undo({ changeId, balanceId: firstId })).toEqual({
            revertedIds: [],
            skippedIds: [firstId]
        });
        expect(consume).toHaveBeenCalledTimes(1);
    });

    it('returns active and deleted rows matching a requestId', async () => {
        const requestId = IdUtil.newId();
        const active = makeRow({ requestId, group: 'stocks', valueMinor: '120000' });
        const deleted = makeRow({ requestId, group: 'fixed_income', valueMinor: '42626', deletedAt: new Date() });
        const domain = new InvestmentBalancesDomain(
            { findByRequestIdWithDeleted: vi.fn().mockResolvedValue([active, deleted]) } as unknown as InvestmentBalancesRepository,
            {} as unknown as InvestmentBalanceChangesRepository
        );

        expect(await domain.findByRequestId(requestId)).toEqual([
            { id: active.id, changeId: active.changeId, group: 'stocks', valueMinor: 120_000, valueDate: '2026-10-02', deleted: false },
            {
                id: deleted.id,
                changeId: deleted.changeId,
                group: 'fixed_income',
                valueMinor: 42_626,
                valueDate: '2026-10-02',
                deleted: true
            }
        ]);
    });
});

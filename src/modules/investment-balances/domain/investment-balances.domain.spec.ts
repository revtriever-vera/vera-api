import { describe, expect, it, vi } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalanceChangesRepository } from '../repositories/investment-balance-changes.repository';
import { InvestmentBalancesRepository } from '../repositories/investment-balances.repository';
import { BalanceInverse } from '../validation/investment-balances.schemas';
import { InvestmentBalancesDomain, resolveBalanceDate } from './investment-balances.domain';
import { InvestmentBalanceDateInFutureError, InvestmentBalanceGroupTotalActiveError } from './investment-balances.errors';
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
    const restore = vi.fn().mockResolvedValue([]);
    const consume = vi.fn().mockResolvedValue(undefined);
    const lock = vi.fn().mockResolvedValue({ id, ...undo, inverse });
    const domain = new InvestmentBalancesDomain(
        { reverseWrite, restore } as unknown as InvestmentBalancesRepository,
        { lock, consume } as unknown as InvestmentBalanceChangesRepository
    );
    return { domain, undo, id, reverseWrite, restore, consume };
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

        expect(result).toEqual({ revertedIds: [fixture.undo.balanceId, first], skippedIds: [updated] });
        expect(fixture.restore).toHaveBeenCalledWith([first, updated], fixture.undo.changeId);
        expect(fixture.consume).toHaveBeenCalledWith(fixture.id);
    });

    it('does not restore covered amounts alongside a total that has since changed', async () => {
        const fixture = undoCase({ kind: 'insert', replacedIds: [IdUtil.newId()] });
        fixture.reverseWrite.mockResolvedValue(false);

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

    it('preserves the original undo when the exact same correction is sent twice', async () => {
        const current = makeRow({ valueMinor: '950000', uncertain: false });
        const pending = {
            id: IdUtil.newId(),
            companyId: current.companyId,
            balanceId: current.id,
            changeId: current.changeId,
            inverse: {
                kind: 'correct',
                previous: {
                    name: 'Shares',
                    bank: 'Bank A',
                    product: 'Equities',
                    uncertain: true,
                    valueMinor: 900_000,
                    valueDate: '2026-10-02'
                }
            }
        };
        const findById = vi.fn().mockResolvedValue(current);
        const update = vi.fn();
        const lockCompany = vi.fn().mockResolvedValue(pending);
        const begin = vi.fn();
        const save = vi.fn();
        const domain = new InvestmentBalancesDomain(
            { findById, update } as unknown as InvestmentBalancesRepository,
            { lockCompany, begin, save } as unknown as InvestmentBalanceChangesRepository
        );

        const result = await domain.correct(current.id, { valueMinor: 950_000 }, '2026-10-02');

        expect(result.undo).toEqual({ balanceId: current.id, changeId: current.changeId });
        expect(begin).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it('does not reuse an insert undo when a no-op correction runs right after creation', async () => {
        const current = makeRow({ valueMinor: '900000', uncertain: false });
        const pending = {
            id: IdUtil.newId(),
            companyId: current.companyId,
            balanceId: current.id,
            changeId: current.changeId,
            inverse: { kind: 'insert', replacedIds: [] }
        };
        const findById = vi.fn().mockResolvedValue(current);
        const update = vi.fn().mockResolvedValue(current);
        const lockCompany = vi.fn().mockResolvedValue(pending);
        const begin = vi.fn().mockResolvedValue(undefined);
        const save = vi.fn().mockResolvedValue(undefined);
        const domain = new InvestmentBalancesDomain(
            { findById, update } as unknown as InvestmentBalancesRepository,
            { lockCompany, begin, save } as unknown as InvestmentBalanceChangesRepository
        );

        const result = await domain.correct(current.id, { valueMinor: 900_000 }, '2026-10-02');

        expect(result.undo.changeId).not.toBe(current.changeId);
        expect(begin).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith(result.undo, expect.objectContaining({ kind: 'correct' }));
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
                { group: 'stocks', valueMinor: 3_000_000, replaces: { kind: 'position', id: targetId } },
                '2027-01-02',
                'manual'
            )
        ).rejects.toBeInstanceOf(InvestmentBalanceGroupTotalActiveError);
    });

    it('keeps the original insert undo when the exact same holding replacement is sent twice', async () => {
        const targetId = IdUtil.newId();
        const existing = makeRow({
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            valueMinor: '3000000',
            replacesKind: 'position',
            replacesId: targetId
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
            { findByReplaces: vi.fn().mockResolvedValue(existing), update } as unknown as InvestmentBalancesRepository,
            { lockCompany: vi.fn().mockResolvedValue(pending) } as unknown as InvestmentBalanceChangesRepository
        );

        const result = await domain.replaceHolding(
            { group: 'stocks', valueMinor: 3_000_000, replaces: { kind: 'position', id: targetId } },
            '2026-10-02',
            'manual'
        );

        expect(result.undo).toEqual({ balanceId: existing.id, changeId: existing.changeId });
        expect(update).not.toHaveBeenCalled();
    });

    it('retires any replacement balance tied to a retired position or fixed-income title', async () => {
        const retireByReplaces = vi.fn().mockResolvedValue(undefined);
        const domain = new InvestmentBalancesDomain(
            { retireByReplaces } as unknown as InvestmentBalancesRepository,
            {} as unknown as InvestmentBalanceChangesRepository
        );
        const posId = IdUtil.newId();
        const titleId = IdUtil.newId();

        await domain.retireReplacement('position', posId);
        await domain.retireReplacement('fixed_income', titleId);

        expect(retireByReplaces).toHaveBeenNthCalledWith(1, { kind: 'position', id: posId });
        expect(retireByReplaces).toHaveBeenNthCalledWith(2, { kind: 'fixed_income', id: titleId });
    });
});

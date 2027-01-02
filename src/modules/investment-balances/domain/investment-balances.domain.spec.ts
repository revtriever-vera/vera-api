import { describe, expect, it, vi } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalanceChangesRepository } from '../repositories/investment-balance-changes.repository';
import { InvestmentBalancesRepository } from '../repositories/investment-balances.repository';
import { BalanceInverse } from '../validation/investment-balances.schemas';
import { InvestmentBalancesDomain } from './investment-balances.domain';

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
});

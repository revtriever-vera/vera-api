import { describe, expect, it, vi } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { PortfolioGroupContributionsRepository } from '../repositories/portfolio-group-contributions.repository';
import { GroupContributionRow } from './group-contribution-registration.types';
import { GroupContributionRegistrationsDomain } from './group-contribution-registrations.domain';

function makeRow(overrides: Partial<GroupContributionRow> = {}): GroupContributionRow {
    const now = new Date('2027-01-02T10:00:00.000Z');
    return {
        id: IdUtil.newId(),
        companyId: IdUtil.newId(),
        requestId: IdUtil.newId(),
        changeId: IdUtil.newId(),
        amountMinor: '900000',
        valueDate: new Date(2027, 0, 2),
        requestedValueDate: null,
        totalBeforeMinor: '6240000',
        totalAfterMinor: '7140000',
        allocations: [
            { group: 'fixed_income', amountMinor: 42_626, balanceId: IdUtil.newId() },
            { group: 'stocks', amountMinor: 857_374, balanceId: IdUtil.newId() }
        ],
        undoneAt: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        ...overrides
    };
}

describe('GroupContributionRegistrationsDomain', () => {
    it('lê, grava, marca como desfeito e exporta registros convertendo datas e valores numéricos', async () => {
        const undoneAt = new Date('2027-01-02T10:05:00.000Z');
        const row = makeRow({ requestedValueDate: new Date(2027, 0, 1), undoneAt });
        const lockCompany = vi.fn().mockResolvedValue(undefined);
        const findByRequestId = vi.fn().mockResolvedValueOnce(row).mockResolvedValueOnce(null);
        const findByChangeId = vi.fn().mockResolvedValueOnce(row).mockResolvedValueOnce(null);
        const insert = vi.fn().mockResolvedValue(row);
        const markUndone = vi.fn().mockResolvedValue(row);
        const listForExport = vi.fn().mockResolvedValue([row]);
        const domain = new GroupContributionRegistrationsDomain({
            lockCompany,
            findByRequestId,
            findByChangeId,
            insert,
            markUndone,
            listForExport
        } as unknown as PortfolioGroupContributionsRepository);

        await domain.lockWrites();
        const byRequest = await domain.findByRequestId(row.requestId);
        expect(byRequest).toMatchObject({
            id: row.id,
            requestId: row.requestId,
            changeId: row.changeId,
            amountMinor: 900_000,
            valueDate: '2027-01-02',
            requestedValueDate: '2027-01-01',
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 7_140_000,
            undoneAt: undoneAt.toISOString()
        });
        expect(await domain.findByRequestId(IdUtil.newId())).toBeNull();
        expect((await domain.findByChangeId(row.changeId))?.id).toBe(row.id);
        expect(await domain.findByChangeId(IdUtil.newId())).toBeNull();

        const allocations = byRequest!.allocations;
        const recorded = await domain.record({
            requestId: row.requestId,
            changeId: row.changeId,
            amountMinor: 900_000,
            valueDate: '2027-01-02',
            requestedValueDate: '2027-01-01',
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 7_140_000,
            allocations
        });
        expect(insert).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: row.requestId, allocations: JSON.stringify(allocations) })
        );
        expect(recorded.id).toBe(row.id);

        await domain.markUndone(row.id);
        expect(markUndone).toHaveBeenCalledWith(row.id);

        const exported = await domain.listForExport();
        expect(exported).toHaveLength(1);
        expect(exported[0]).toMatchObject({
            requestId: row.requestId,
            currency: 'BRL',
            amountMinor: 900_000,
            undoneAt: undoneAt.toISOString()
        });
        expect(lockCompany).toHaveBeenCalledTimes(1);
    });
});

import { describe, expect, it, vi } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { PortfolioGroupTargetsRepository } from '../repositories/portfolio-group-targets.repository';
import { GroupTargetsMustSum100Error } from './contribution.errors';
import { GroupTargetsDomain } from './group-targets.domain';
import { GroupTargetItem, GroupTargetsRow } from './group-targets.types';

const PROTOTYPE_INPUT: GroupTargetItem[] = [
    { group: 'fixed_income', targetBps: 6000 },
    { group: 'stocks', targetBps: 2500 },
    { group: 'real_estate_funds', targetBps: 1500 },
    { group: 'international', targetBps: 0 },
    { group: 'crypto', targetBps: 0 }
];

function makeRow(overrides: Partial<GroupTargetsRow> = {}): GroupTargetsRow {
    return {
        id: IdUtil.newId(),
        companyId: IdUtil.newId(),
        fixedIncomeBps: 6000,
        stocksBps: 2500,
        realEstateFundsBps: 1500,
        internationalBps: 0,
        cryptoBps: 0,
        changeId: IdUtil.newId(),
        previousTargets: { kind: 'empty' },
        createdAt: new Date('2027-01-02T10:00:00.000Z'),
        updatedAt: new Date('2027-01-02T10:00:00.000Z'),
        deletedAt: null,
        ...overrides
    };
}

function build(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
    const repository = {
        findCurrent: vi.fn().mockResolvedValue(null),
        findByChangeIdWithDeleted: vi.fn().mockResolvedValue(null),
        lockCompany: vi.fn().mockResolvedValue(null),
        saveCurrent: vi.fn(),
        clearFirstSave: vi.fn().mockResolvedValue(null),
        restoreTargets: vi.fn().mockResolvedValue(null),
        ...overrides
    };
    return { domain: new GroupTargetsDomain(repository as unknown as PortfolioGroupTargetsRepository), repository };
}

describe('GroupTargetsDomain', () => {
    it('grava a primeira divisão com inverso empty e reaproveita o mesmo changeId ao repetir a gravação igual', async () => {
        const saved = makeRow({ previousTargets: { kind: 'empty' } });
        const { domain, repository } = build({
            lockCompany: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(saved),
            saveCurrent: vi.fn().mockResolvedValue(saved)
        });

        const first = await domain.save(PROTOTYPE_INPUT);
        const repeated = await domain.save(PROTOTYPE_INPUT);

        expect(repository.saveCurrent).toHaveBeenCalledTimes(1);
        expect(repository.saveCurrent).toHaveBeenCalledWith(
            expect.objectContaining({
                fixedIncomeBps: 6000,
                stocksBps: 2500,
                realEstateFundsBps: 1500,
                internationalBps: 0,
                cryptoBps: 0,
                previousTargets: JSON.stringify({ kind: 'empty' })
            })
        );
        expect(first.undo).toEqual({ changeId: saved.changeId });
        expect(repeated).toEqual(first);
    });

    it('recusa soma diferente de 10000 antes de abrir lock ou gravar', async () => {
        const { domain, repository } = build();

        await expect(domain.save([{ group: 'stocks', targetBps: 9000 }])).rejects.toBeInstanceOf(GroupTargetsMustSum100Error);

        expect(repository.lockCompany).not.toHaveBeenCalled();
        expect(repository.saveCurrent).not.toHaveBeenCalled();
    });

    it('ao editar uma divisão existente, guarda o valor anterior para o desfazer', async () => {
        const previous = makeRow();
        const updated = makeRow({ fixedIncomeBps: 5000, stocksBps: 3000, realEstateFundsBps: 2000 });
        const { domain, repository } = build({
            lockCompany: vi.fn().mockResolvedValue(previous),
            saveCurrent: vi.fn().mockResolvedValue(updated)
        });

        const result = await domain.save([
            { group: 'fixed_income', targetBps: 5000 },
            { group: 'stocks', targetBps: 3000 },
            { group: 'real_estate_funds', targetBps: 2000 }
        ]);

        expect(repository.saveCurrent).toHaveBeenCalledWith(
            expect.objectContaining({
                previousTargets: JSON.stringify({
                    kind: 'targets',
                    targets: { fixed_income: 6000, stocks: 2500, real_estate_funds: 1500, international: 0, crypto: 0 }
                })
            })
        );
        expect(result.undo).toEqual({ changeId: updated.changeId });
    });

    it('desfaz primeira gravação, edição, repetição idempotente e mudança substituída', async () => {
        const firstRow = makeRow({ previousTargets: { kind: 'empty' } });
        const first = build({
            lockCompany: vi.fn().mockResolvedValue(firstRow),
            findByChangeIdWithDeleted: vi.fn().mockResolvedValue(firstRow)
        });
        expect(await first.domain.undo(firstRow.changeId)).toEqual({ reverted: true, skipped: false, targets: null });
        expect(first.repository.clearFirstSave).toHaveBeenCalledWith(firstRow.changeId);

        const editedRow = makeRow({
            fixedIncomeBps: 5000,
            stocksBps: 3000,
            realEstateFundsBps: 2000,
            previousTargets: {
                kind: 'targets',
                targets: { fixed_income: 6000, stocks: 2500, real_estate_funds: 1500, international: 0, crypto: 0 }
            }
        });
        const edited = build({
            lockCompany: vi.fn().mockResolvedValue(editedRow),
            findByChangeIdWithDeleted: vi.fn().mockResolvedValue(editedRow)
        });
        expect(await edited.domain.undo(editedRow.changeId)).toEqual({ reverted: true, skipped: false, targets: PROTOTYPE_INPUT });
        expect(edited.repository.restoreTargets).toHaveBeenCalledWith(editedRow.changeId, {
            fixedIncomeBps: 6000,
            stocksBps: 2500,
            realEstateFundsBps: 1500,
            internationalBps: 0,
            cryptoBps: 0
        });

        const consumed = build({
            lockCompany: vi.fn().mockResolvedValue(null),
            findByChangeIdWithDeleted: vi.fn().mockResolvedValue(makeRow({ previousTargets: null, deletedAt: new Date() }))
        });
        expect(await consumed.domain.undo(IdUtil.newId())).toEqual({ reverted: false, skipped: false, targets: null });

        const superseded = build({
            lockCompany: vi.fn().mockResolvedValue(firstRow),
            findByChangeIdWithDeleted: vi.fn().mockResolvedValue(null)
        });
        expect(await superseded.domain.undo(IdUtil.newId())).toEqual({ reverted: false, skipped: true, targets: PROTOTYPE_INPUT });
    });

    it('expõe leitura atual, presença e exportação em consulta única', async () => {
        const row = makeRow();
        const withoutPending = makeRow({ previousTargets: null });
        const present = build({ findCurrent: vi.fn().mockResolvedValue(row) });
        const settled = build({ findCurrent: vi.fn().mockResolvedValue(withoutPending) });
        const absent = build({ findCurrent: vi.fn().mockResolvedValue(null) });

        expect(await present.domain.hasCurrent()).toBe(true);
        expect(await present.domain.findCurrent()).toEqual({ targets: PROTOTYPE_INPUT, updatedAt: row.updatedAt.toISOString() });
        expect(await present.domain.findCurrentMap()).toEqual({
            fixed_income: 6000,
            stocks: 2500,
            real_estate_funds: 1500,
            international: 0,
            crypto: 0
        });
        present.repository.findCurrent.mockClear();
        expect(await present.domain.findCurrentForExport()).toEqual({
            targets: PROTOTYPE_INPUT,
            updatedAt: row.updatedAt.toISOString(),
            pendingChange: { changeId: row.changeId, kind: 'empty' }
        });
        expect(present.repository.findCurrent).toHaveBeenCalledTimes(1);
        expect(await settled.domain.findCurrentForExport()).toEqual({
            targets: PROTOTYPE_INPUT,
            updatedAt: withoutPending.updatedAt.toISOString(),
            pendingChange: null
        });
        expect(await absent.domain.hasCurrent()).toBe(false);
        expect(await absent.domain.findCurrent()).toBeNull();
        expect(await absent.domain.findCurrentMap()).toBeNull();
        expect(await absent.domain.findCurrentForExport()).toEqual({
            targets: null,
            updatedAt: null,
            pendingChange: null
        });
    });
});

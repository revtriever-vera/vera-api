import { describe, expect, it, vi } from 'vitest';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { MonthlyPlansRepository } from '../repositories/monthly-plans.repository';
import { MonthlyPlanDomain } from './monthly-plan.domain';
import { MonthlyPlanRow } from './monthly-plan.types';
import { MonthlyPlanConflictError } from './spending-summary.errors';

function planRow(overrides: Partial<MonthlyPlanRow> = {}): MonthlyPlanRow {
    return {
        id: 'row-1',
        companyId: 'company-1',
        kind: 'income',
        effectiveFrom: '2026-12',
        amountMinor: null,
        revision: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        deletedAt: null,
        ...overrides
    };
}

function build() {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
    const findEffective = vi.fn().mockResolvedValue([]);
    const findLatestBefore = vi.fn().mockResolvedValue(null);
    const lock = vi.fn().mockResolvedValue(planRow());
    const saveValue = vi.fn().mockResolvedValue('rev-new');
    const listRecorded = vi.fn().mockResolvedValue([]);
    const domain = new MonthlyPlanDomain({
        findEffective,
        findLatestBefore,
        lock,
        saveValue,
        listRecorded
    } as unknown as MonthlyPlansRepository);
    return { domain, findEffective, findLatestBefore, lock, saveValue, listRecorded };
}

describe('MonthlyPlanDomain', () => {
    it('devolve renda e meta vazias quando não há registros vigentes', async () => {
        const { domain } = build();

        await expect(domain.effective('2026-12')).resolves.toEqual({
            income: { amountMinor: null, effectiveFrom: null, revision: null },
            savingsGoal: { amountMinor: null, effectiveFrom: null, revision: null }
        });
    });

    it('converte valores em centavos e preserva a revisão mesmo quando limpo', async () => {
        const { domain, findEffective } = build();
        findEffective.mockResolvedValue([
            planRow({ kind: 'income', effectiveFrom: '2026-10', amountMinor: '780000', revision: 'rev-inc' }),
            planRow({ id: 'row-2', kind: 'savings_goal', effectiveFrom: '2026-12', amountMinor: null, revision: 'rev-goal' })
        ]);

        await expect(domain.effective('2026-12')).resolves.toEqual({
            income: { amountMinor: 780_000, effectiveFrom: '2026-10', revision: 'rev-inc' },
            savingsGoal: { amountMinor: null, effectiveFrom: null, revision: 'rev-goal' }
        });
    });

    it('grava o primeiro valor e devolve anterior nulo com a nova revisão', async () => {
        const { domain, saveValue } = build();

        const result = await domain.change({ month: '2026-12', kind: 'income', amountMinor: 746_025, expectedRevision: null });

        expect(saveValue).toHaveBeenCalledWith('row-1', 746_025);
        expect(result).toEqual({
            month: '2026-12',
            kind: 'income',
            amountMinor: 746_025,
            effectiveFrom: '2026-12',
            previousAmountMinor: null,
            revision: 'rev-new',
            outcome: 'changed'
        });
    });

    it('usa a revisão e o valor herdados do mês anterior ao editar um mês sem linha própria', async () => {
        const { domain, lock, findLatestBefore, saveValue } = build();
        lock.mockResolvedValue(planRow({ id: 'row-jan', effectiveFrom: '2027-01', amountMinor: null, revision: null }));
        findLatestBefore.mockResolvedValue(planRow({ effectiveFrom: '2026-12', amountMinor: '700000', revision: 'rev-dec' }));

        const result = await domain.change({ month: '2027-01', kind: 'income', amountMinor: 900_000, expectedRevision: 'rev-dec' });

        expect(findLatestBefore).toHaveBeenCalledWith('income', '2027-01');
        expect(saveValue).toHaveBeenCalledWith('row-jan', 900_000);
        expect(result).toEqual({
            month: '2027-01',
            kind: 'income',
            amountMinor: 900_000,
            effectiveFrom: '2027-01',
            previousAmountMinor: 700_000,
            revision: 'rev-new',
            outcome: 'changed'
        });
    });

    it('devolve unchanged sem gravar quando o valor pedido já está vigente', async () => {
        const { domain, lock, saveValue } = build();
        lock.mockResolvedValue(planRow({ amountMinor: '120000', kind: 'savings_goal', revision: 'rev-1' }));

        const result = await domain.change({ month: '2026-12', kind: 'savings_goal', amountMinor: 120_000, expectedRevision: 'rev-stale' });

        expect(saveValue).not.toHaveBeenCalled();
        expect(result).toEqual({
            month: '2026-12',
            kind: 'savings_goal',
            amountMinor: 120_000,
            effectiveFrom: '2026-12',
            previousAmountMinor: 120_000,
            revision: 'rev-1',
            outcome: 'unchanged'
        });
    });

    it('lança conflito 409 sem sobrescrever quando a revisão esperada está defasada', async () => {
        const { domain, lock, saveValue } = build();
        lock.mockResolvedValue(planRow({ amountMinor: '900000', revision: 'rev-newer' }));

        const error = await domain
            .change({ month: '2026-12', kind: 'income', amountMinor: null, expectedRevision: 'rev-older' })
            .catch((failure: unknown) => failure);

        expect(error).toBeInstanceOf(MonthlyPlanConflictError);
        expect(error).toMatchObject({
            code: 'summary.monthly_plan_conflict',
            status: 409,
            meta: { month: '2026-12', kind: 'income', revision: 'rev-newer' }
        });
        expect(saveValue).not.toHaveBeenCalled();
    });

    it('limpa o valor para nulo e devolve effectiveFrom nulo', async () => {
        const { domain, lock, saveValue } = build();
        lock.mockResolvedValue(planRow({ kind: 'savings_goal', amountMinor: '120000', revision: 'rev-1' }));

        const result = await domain.change({ month: '2026-12', kind: 'savings_goal', amountMinor: null, expectedRevision: 'rev-1' });

        expect(saveValue).toHaveBeenCalledWith('row-1', null);
        expect(result).toEqual({
            month: '2026-12',
            kind: 'savings_goal',
            amountMinor: null,
            effectiveFrom: null,
            previousAmountMinor: 120_000,
            revision: 'rev-new',
            outcome: 'changed'
        });
    });

    it('exporta os registros gravados sem identificadores internos nem revisões', async () => {
        const { domain, listRecorded } = build();
        listRecorded.mockResolvedValue([
            planRow({ kind: 'income', effectiveFrom: '2026-12', amountMinor: '780000', revision: 'rev-1' }),
            planRow({ id: 'row-2', kind: 'income', effectiveFrom: '2027-01', amountMinor: null, revision: 'rev-2' }),
            planRow({ id: 'row-3', kind: 'savings_goal', effectiveFrom: '2026-12', amountMinor: '120000', revision: 'rev-3' })
        ]);

        await expect(domain.exportEntries()).resolves.toEqual([
            { kind: 'income', effectiveFrom: '2026-12', amountMinor: 780_000 },
            { kind: 'income', effectiveFrom: '2027-01', amountMinor: null },
            { kind: 'savings_goal', effectiveFrom: '2026-12', amountMinor: 120_000 }
        ]);
    });
});

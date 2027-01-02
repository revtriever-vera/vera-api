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
        defined: false,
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
    const findForMonth = vi.fn().mockResolvedValue([]);
    const findLatestBefore = vi.fn().mockResolvedValue(null);
    const lock = vi.fn().mockResolvedValue(planRow());
    const saveValue = vi.fn().mockResolvedValue('rev-new');
    const listRecorded = vi.fn().mockResolvedValue([]);
    const domain = new MonthlyPlanDomain({
        findEffective,
        findForMonth,
        findLatestBefore,
        lock,
        saveValue,
        listRecorded
    } as unknown as MonthlyPlansRepository);
    return { domain, findEffective, findForMonth, findLatestBefore, lock, saveValue, listRecorded };
}

describe('MonthlyPlanDomain', () => {
    it('devolve renda e meta vazias quando não há registros vigentes', async () => {
        const { domain } = build();

        await expect(domain.effective('2026-12')).resolves.toEqual({
            income: { amountMinor: null, effectiveFrom: null, revision: null },
            savingsGoal: { amountMinor: null, effectiveFrom: null, revision: null }
        });
    });

    it('converte valores em centavos e preserva a revisão própria quando o mês voltou a herdar', async () => {
        const { domain, findEffective, findForMonth } = build();
        findEffective.mockResolvedValue([
            planRow({ kind: 'income', effectiveFrom: '2026-10', defined: true, amountMinor: '780000', revision: 'rev-oct' }),
            planRow({ id: 'row-2', kind: 'savings_goal', effectiveFrom: '2026-12', defined: true, amountMinor: null, revision: 'rev-goal' })
        ]);
        findForMonth.mockResolvedValue([
            planRow({
                id: 'row-dec',
                kind: 'income',
                effectiveFrom: '2026-12',
                defined: false,
                amountMinor: null,
                revision: 'rev-reverted'
            }),
            planRow({ id: 'row-2', kind: 'savings_goal', effectiveFrom: '2026-12', defined: true, amountMinor: null, revision: 'rev-goal' })
        ]);

        await expect(domain.effective('2026-12')).resolves.toEqual({
            income: { amountMinor: 780_000, effectiveFrom: '2026-10', revision: 'rev-reverted' },
            savingsGoal: { amountMinor: null, effectiveFrom: null, revision: 'rev-goal' }
        });
    });

    it('grava o primeiro valor indicando que o mês antes herdava', async () => {
        const { domain, saveValue } = build();

        const result = await domain.change({
            month: '2026-12',
            kind: 'income',
            amountMinor: 746_025,
            inherit: false,
            expectedRevision: null
        });

        expect(saveValue).toHaveBeenCalledWith('row-1', true, 746_025);
        expect(result).toEqual({
            month: '2026-12',
            kind: 'income',
            amountMinor: 746_025,
            effectiveFrom: '2026-12',
            inherited: false,
            previousAmountMinor: null,
            previousInherited: true,
            revision: 'rev-new',
            outcome: 'changed'
        });
    });

    it('grava valor próprio em janeiro mesmo quando coincide com o valor herdado de dezembro', async () => {
        const { domain, lock, findLatestBefore, saveValue } = build();
        lock.mockResolvedValue(planRow({ id: 'row-jan', effectiveFrom: '2027-01', defined: false, amountMinor: null, revision: null }));
        findLatestBefore.mockResolvedValue(
            planRow({ effectiveFrom: '2026-12', defined: true, amountMinor: '700000', revision: 'rev-dec' })
        );

        const result = await domain.change({
            month: '2027-01',
            kind: 'income',
            amountMinor: 700_000,
            inherit: false,
            expectedRevision: 'rev-dec'
        });

        expect(saveValue).toHaveBeenCalledWith('row-jan', true, 700_000);
        expect(result).toEqual({
            month: '2027-01',
            kind: 'income',
            amountMinor: 700_000,
            effectiveFrom: '2027-01',
            inherited: false,
            previousAmountMinor: null,
            previousInherited: true,
            revision: 'rev-new',
            outcome: 'changed'
        });
    });

    it('restaura herança com inherit=true devolvendo o valor herdado do mês anterior', async () => {
        const { domain, lock, findLatestBefore, saveValue } = build();
        lock.mockResolvedValue(
            planRow({ id: 'row-jan', effectiveFrom: '2027-01', defined: true, amountMinor: '950000', revision: 'rev-jan' })
        );
        findLatestBefore.mockResolvedValue(
            planRow({ effectiveFrom: '2026-12', defined: true, amountMinor: '800000', revision: 'rev-dec' })
        );

        const result = await domain.change({
            month: '2027-01',
            kind: 'income',
            amountMinor: null,
            inherit: true,
            expectedRevision: 'rev-jan'
        });

        expect(saveValue).toHaveBeenCalledWith('row-jan', false, null);
        expect(result).toEqual({
            month: '2027-01',
            kind: 'income',
            amountMinor: 800_000,
            effectiveFrom: '2026-12',
            inherited: true,
            previousAmountMinor: 950_000,
            previousInherited: false,
            revision: 'rev-new',
            outcome: 'changed'
        });
    });

    it('devolve unchanged sem gravar ao repetir o valor próprio ou ao pedir inherit em mês que já herda', async () => {
        const { domain, lock, saveValue } = build();
        lock.mockResolvedValue(planRow({ defined: true, amountMinor: '120000', kind: 'savings_goal', revision: 'rev-1' }));

        const repeatedOwn = await domain.change({
            month: '2026-12',
            kind: 'savings_goal',
            amountMinor: 120_000,
            inherit: false,
            expectedRevision: 'rev-stale'
        });
        expect(repeatedOwn).toMatchObject({ outcome: 'unchanged', inherited: false, previousInherited: false, revision: 'rev-1' });

        lock.mockResolvedValue(planRow({ defined: false, amountMinor: null, kind: 'income', revision: 'rev-2' }));
        const alreadyInherited = await domain.change({
            month: '2026-12',
            kind: 'income',
            amountMinor: null,
            inherit: true,
            expectedRevision: 'rev-stale'
        });
        expect(alreadyInherited).toMatchObject({ outcome: 'unchanged', inherited: true, previousInherited: true, revision: 'rev-2' });
        expect(saveValue).not.toHaveBeenCalled();
    });

    it('lança conflito 409 sem sobrescrever quando a revisão esperada está defasada', async () => {
        const { domain, lock, saveValue } = build();
        lock.mockResolvedValue(planRow({ defined: true, amountMinor: '900000', revision: 'rev-newer' }));

        const error = await domain
            .change({ month: '2026-12', kind: 'income', amountMinor: null, inherit: true, expectedRevision: 'rev-older' })
            .catch((failure: unknown) => failure);

        expect(error).toBeInstanceOf(MonthlyPlanConflictError);
        expect(error).toMatchObject({
            code: 'summary.monthly_plan_conflict',
            status: 409,
            meta: { month: '2026-12', kind: 'income', revision: 'rev-newer' }
        });
        expect(saveValue).not.toHaveBeenCalled();
    });

    it('distingue limpar explicitamente (defined=true, amountMinor=null) de voltar a herdar', async () => {
        const { domain, lock, saveValue } = build();
        lock.mockResolvedValue(planRow({ kind: 'savings_goal', defined: true, amountMinor: '120000', revision: 'rev-1' }));

        const result = await domain.change({
            month: '2026-12',
            kind: 'savings_goal',
            amountMinor: null,
            inherit: false,
            expectedRevision: 'rev-1'
        });

        expect(saveValue).toHaveBeenCalledWith('row-1', true, null);
        expect(result).toEqual({
            month: '2026-12',
            kind: 'savings_goal',
            amountMinor: null,
            effectiveFrom: null,
            inherited: false,
            previousAmountMinor: 120_000,
            previousInherited: false,
            revision: 'rev-new',
            outcome: 'changed'
        });
    });

    it('exporta apenas os registros definidos sem identificadores internos nem revisões', async () => {
        const { domain, listRecorded } = build();
        listRecorded.mockResolvedValue([
            planRow({ kind: 'income', effectiveFrom: '2026-12', defined: true, amountMinor: '780000', revision: 'rev-1' }),
            planRow({ id: 'row-2', kind: 'income', effectiveFrom: '2027-01', defined: true, amountMinor: null, revision: 'rev-2' }),
            planRow({
                id: 'row-3',
                kind: 'savings_goal',
                effectiveFrom: '2026-12',
                defined: true,
                amountMinor: '120000',
                revision: 'rev-3'
            })
        ]);

        await expect(domain.exportEntries()).resolves.toEqual([
            { kind: 'income', effectiveFrom: '2026-12', amountMinor: 780_000 },
            { kind: 'income', effectiveFrom: '2027-01', amountMinor: null },
            { kind: 'savings_goal', effectiveFrom: '2026-12', amountMinor: 120_000 }
        ]);
    });
});

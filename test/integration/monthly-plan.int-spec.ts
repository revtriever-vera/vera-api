import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitApplication } from '../../src/modules/statement-import/application/import-commit.application';
import { ImportCommitView } from '../../src/modules/statement-import/domain/statement-import.types';
import { MonthlyPlanExportEntry, MonthlyPlanResult } from '../../src/modules/spending-summary/domain/monthly-plan.types';
import { MonthlySurplus } from '../../src/modules/spending-summary/domain/monthly-surplus.types';
import { MAX_DECLARED_INCOME_MINOR, MonthlySummary } from '../../src/modules/spending-summary/domain/spending-summary.types';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';
import { CapturingPublisher } from './support/queue';

const SUMMARY: string = '/spending/summary?month=';
const INCOME: string = '/spending/summary/income';
const GOAL: string = '/spending/summary/savings-goal';
const COVERAGE: string = '/spending/summary/coverage';

function statementOf(month: string, from: string, to: string, lines: readonly [string, string, string][]): string {
    return [
        '<OFX><CURDEF>BRL<BANKACCTFROM><BANKID>260<ACCTID>00001234<ACCTTYPE>CHECKING</BANKACCTFROM>',
        `<BANKTRANLIST><DTSTART>${from}<DTEND>${to}`,
        ...lines.map(([date, amount, name], index) => {
            const fitId = `${month}-${date}-${String(index)}`;
            return `<STMTTRN><DTPOSTED>${date}<TRNAMT>${amount}<FITID>${fitId}<NAME>${name}</STMTTRN>`;
        }),
        '</BANKTRANLIST></OFX>'
    ].join('\n');
}

const DECEMBER_WITH_SALARY: string = statementOf('2025-12', '20251201', '20251231', [
    ['20251205', '5000.00', 'SALARIO'],
    ['20251220', '-3750.00', 'ALUGUEL']
]);
const JANUARY_WITH_SALARY: string = statementOf('2026-01', '20260101', '20260131', [
    ['20260105', '5000.00', 'SALARIO'],
    ['20260120', '-3750.00', 'ALUGUEL']
]);
const DECEMBER_NO_INCOME_PARTIAL: string = statementOf('2025-12', '20251201', '20251220', [
    ['20251205', '5000.00', 'CREDITO AVULSO'],
    ['20251210', '-2500.00', 'PAGAMENTO FATURA NUBANK'],
    ['20251215', '-4750.00', 'ALUGUEL']
]);
const DECEMBER_NO_INCOME_COMPLETE: string = statementOf('2025-12', '20251201', '20251231', [
    ['20251205', '5000.00', 'CREDITO AVULSO'],
    ['20251215', '-7250.00', 'ALUGUEL']
]);

describe('monthly income and savings goal', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('monthly_plan', new CapturingPublisher());
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function commit(owner: Account, ofx: string): Promise<ImportCommitView> {
        const imports = harness.app.get(ImportCommitApplication, { strict: false });
        const buffer = Buffer.from(ofx);
        return harness.inCompany(owner.company.id, () =>
            imports.commit({ buffer, originalname: 'statement.ofx', size: buffer.length }, {})
        );
    }

    async function summary(owner: Account, month: string, includeSurplus: boolean = true): Promise<MonthlySummary> {
        const suffix = includeSurplus ? '&includeSurplus=true' : '';
        const response = await harness.call<MonthlySummary>(owner.token, 'GET', `${SUMMARY}${month}${suffix}`);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function surplusOf(owner: Account, month: string): Promise<MonthlySurplus> {
        const body = await summary(owner, month, true);
        expect(body.surplus).toBeDefined();
        return body.surplus as MonthlySurplus;
    }

    async function putPlan(
        owner: Account,
        path: string,
        month: string,
        amountMinor: number | null,
        expectedRevision: string | null,
        inherit?: boolean
    ): Promise<ApiResponse<MonthlyPlanResult>> {
        const payload =
            inherit === undefined ? { month, amountMinor, expectedRevision } : { month, amountMinor, inherit, expectedRevision };
        return harness.call<MonthlyPlanResult>(owner.token, 'PUT', path, payload);
    }

    async function undoPlan(owner: Account, path: string, previous: MonthlyPlanResult): Promise<ApiResponse<MonthlyPlanResult>> {
        return putPlan(owner, path, previous.month, previous.previousAmountMinor, previous.revision, previous.previousInherited);
    }

    it('aplica renda a partir do mês informado, zera countedMinor da renda substituída e preserva o resumo legado', async () => {
        const owner = await harness.signUp('vigencia');
        await commit(owner, DECEMBER_WITH_SALARY);
        await commit(owner, JANUARY_WITH_SALARY);
        await harness.call(owner.token, 'PUT', '/spending/settings', {
            savingsGoalBps: 2500,
            incomeMode: 'declared',
            declaredIncomeMinor: 1_100_000
        });

        const legacyBefore = await summary(owner, '2026-01', false);
        expect(legacyBefore).not.toHaveProperty('surplus');
        expect(legacyBefore.goal).toMatchObject({ bps: 2500 });

        expect(await surplusOf(owner, '2025-12')).toMatchObject({
            status: 'certain',
            incomeMinor: 500_000,
            savedMinor: 125_000,
            income: {
                source: 'statement',
                effectiveMinor: 500_000,
                statementMinor: 500_000,
                declaredMinor: null,
                declaredEffectiveFrom: null,
                declaredRevision: null
            },
            savingsGoal: {
                defined: false,
                amountMinor: null,
                effectiveFrom: null,
                revision: null,
                gapMinor: null,
                excessMinor: null
            }
        });

        const setJanuary = await putPlan(owner, INCOME, '2026-01', 900_000, null);
        expect(setJanuary.status).toBe(200);
        expect(setJanuary.body).toMatchObject({
            month: '2026-01',
            kind: 'income',
            amountMinor: 900_000,
            effectiveFrom: '2026-01',
            inherited: false,
            previousAmountMinor: null,
            previousInherited: true,
            outcome: 'changed',
            revision: expect.any(String)
        });

        expect(await surplusOf(owner, '2025-12')).toMatchObject({
            incomeMinor: 500_000,
            savedMinor: 125_000,
            income: { source: 'statement', statementMinor: 500_000, declaredMinor: null }
        });

        const january = await surplusOf(owner, '2026-01');
        expect(january).toMatchObject({
            status: 'certain',
            incomeMinor: 900_000,
            expensesMinor: 375_000,
            savedMinor: 525_000,
            income: {
                source: 'declared',
                effectiveMinor: 900_000,
                statementMinor: 500_000,
                declaredMinor: 900_000,
                declaredEffectiveFrom: '2026-01',
                declaredRevision: setJanuary.body.revision
            }
        });
        expect(january.entries).toHaveLength(2);
        expect(january.entries.find((item) => item.kind === 'income')).toMatchObject({ amountMinor: 500_000, countedMinor: 0 });
        const entriesSum = january.entries.reduce((sum, item) => sum + item.countedMinor, 0);
        expect(entriesSum + (january.income.declaredMinor ?? 0)).toBe(january.savedMinor);

        expect(await surplusOf(owner, '2026-02')).toMatchObject({
            income: {
                source: 'declared',
                effectiveMinor: 900_000,
                declaredMinor: 900_000,
                declaredEffectiveFrom: '2026-01',
                declaredRevision: setJanuary.body.revision
            }
        });
        expect(await summary(owner, '2026-01', false)).toEqual(legacyBefore);
    });

    it('mantém a meta sem renda, preserva estado parcial e calcula falta e folga no servidor', async () => {
        const owner = await harness.signUp('meta-e-parcial');
        await commit(owner, DECEMBER_NO_INCOME_PARTIAL);

        const goal = await putPlan(owner, GOAL, '2025-12', 120_000, null);
        expect(goal.status).toBe(200);
        expect(await surplusOf(owner, '2025-12')).toMatchObject({
            status: 'no_income',
            incomeMinor: 0,
            expensesMinor: 725_000,
            savedMinor: null,
            income: { source: 'none', effectiveMinor: null, statementMinor: 0, declaredMinor: null },
            savingsGoal: {
                defined: true,
                amountMinor: 120_000,
                effectiveFrom: '2025-12',
                revision: goal.body.revision,
                gapMinor: null,
                excessMinor: null
            }
        });

        const income = await putPlan(owner, INCOME, '2025-12', 780_000, null);
        expect(income.status).toBe(200);
        expect(await surplusOf(owner, '2025-12')).toMatchObject({
            status: 'partial',
            reasons: ['incomplete_month', 'missing_card_statement'],
            incomeMinor: 780_000,
            expensesMinor: 725_000,
            savedMinor: 55_000,
            savingsGoal: { defined: true, amountMinor: 120_000, gapMinor: 65_000, excessMinor: 0 }
        });

        const cleanOwner = await harness.signUp('meta-completa');
        await commit(cleanOwner, DECEMBER_NO_INCOME_COMPLETE);
        await putPlan(cleanOwner, GOAL, '2025-12', 120_000, null);
        const deficit = await putPlan(cleanOwner, INCOME, '2025-12', 650_000, null);
        expect(await surplusOf(cleanOwner, '2025-12')).toMatchObject({
            status: 'certain',
            reasons: [],
            savedMinor: -75_000,
            unverifiedInflowMinor: 500_000,
            savingsGoal: { defined: true, amountMinor: 120_000, gapMinor: 195_000, excessMinor: 0 }
        });
        await putPlan(cleanOwner, INCOME, '2025-12', 900_000, deficit.body.revision);
        expect(await surplusOf(cleanOwner, '2025-12')).toMatchObject({
            status: 'certain',
            savedMinor: 175_000,
            savingsGoal: { defined: true, amountMinor: 120_000, gapMinor: 0, excessMinor: 55_000 }
        });
    });

    it.each<[string, string, 'income' | 'savings_goal']>([
        ['renda', INCOME, 'income'],
        ['meta', GOAL, 'savings_goal']
    ])('depois de desfazer %s sem valor prévio ou herdado, o mês volta a herdar de dezembro', async (_label, path, kind) => {
        const readAmount = (item: MonthlySurplus): number | null =>
            kind === 'income' ? item.income.declaredMinor : item.savingsGoal.amountMinor;
        const readRevision = (item: MonthlySurplus): string | null =>
            kind === 'income' ? item.income.declaredRevision : item.savingsGoal.revision;

        const emptyStart = await harness.signUp(`herda-vazio-${kind}`);
        const janFirst = await putPlan(emptyStart, path, '2026-01', 900_000, null);
        expect(janFirst.body).toMatchObject({ previousInherited: true, previousAmountMinor: null });
        const janUndone = await undoPlan(emptyStart, path, janFirst.body);
        expect(janUndone.body).toMatchObject({ inherited: true, amountMinor: null, effectiveFrom: null, outcome: 'changed' });
        await putPlan(emptyStart, path, '2025-12', 746_025, null);
        expect(readAmount(await surplusOf(emptyStart, '2025-12'))).toBe(746_025);
        const janAfterDec = await surplusOf(emptyStart, '2026-01');
        expect(readAmount(janAfterDec)).toBe(746_025);
        expect((await putPlan(emptyStart, path, '2026-01', 810_000, readRevision(janAfterDec))).status).toBe(200);

        const inheritedStart = await harness.signUp(`herda-dez-${kind}`);
        const dec = await putPlan(inheritedStart, path, '2025-12', 800_000, null);
        const jan = await putPlan(inheritedStart, path, '2026-01', 950_000, dec.body.revision);
        expect(jan.body).toMatchObject({ previousInherited: true, previousAmountMinor: null });
        const undone = await undoPlan(inheritedStart, path, jan.body);
        expect(undone.body).toMatchObject({
            inherited: true,
            amountMinor: 800_000,
            effectiveFrom: '2025-12',
            previousAmountMinor: 950_000,
            previousInherited: false,
            outcome: 'changed'
        });
        await putPlan(inheritedStart, path, '2025-12', 850_000, dec.body.revision);
        expect(readAmount(await surplusOf(inheritedStart, '2026-01'))).toBe(850_000);
    });

    it('grava valor próprio quando a pessoa afirma em janeiro o mesmo valor herdado de dezembro e distingue null explícito', async () => {
        const owner = await harness.signUp('afirma-herdado');
        const dec = await putPlan(owner, INCOME, '2025-12', 800_000, null);

        const affirmed = await putPlan(owner, INCOME, '2026-01', 800_000, dec.body.revision);
        expect(affirmed.status).toBe(200);
        expect(affirmed.body).toMatchObject({
            amountMinor: 800_000,
            effectiveFrom: '2026-01',
            inherited: false,
            previousInherited: true,
            previousAmountMinor: null,
            outcome: 'changed'
        });
        const repeated = await putPlan(owner, INCOME, '2026-01', 800_000, dec.body.revision);
        expect(repeated.body).toMatchObject({ outcome: 'unchanged', inherited: false, revision: affirmed.body.revision });

        await putPlan(owner, INCOME, '2025-12', 850_000, dec.body.revision);
        expect(await surplusOf(owner, '2026-01')).toMatchObject({
            income: { declaredMinor: 800_000, declaredEffectiveFrom: '2026-01' }
        });

        const cleared = await putPlan(owner, INCOME, '2026-01', null, affirmed.body.revision);
        expect(cleared.body).toMatchObject({ amountMinor: null, effectiveFrom: null, inherited: false, outcome: 'changed' });
        expect(await surplusOf(owner, '2025-12')).toMatchObject({ income: { declaredMinor: 850_000 } });
        expect(await surplusOf(owner, '2026-01')).toMatchObject({ income: { declaredMinor: null } });
        expect(await surplusOf(owner, '2026-02')).toMatchObject({ income: { declaredMinor: null } });

        const overCleared = await putPlan(owner, INCOME, '2026-01', 920_000, cleared.body.revision);
        expect(overCleared.body).toMatchObject({ previousInherited: false, previousAmountMinor: null });
        const restoredCleared = await undoPlan(owner, INCOME, overCleared.body);
        expect(restoredCleared.body).toMatchObject({ amountMinor: null, inherited: false, outcome: 'changed' });
        expect(await surplusOf(owner, '2026-01')).toMatchObject({ income: { declaredMinor: null } });
    });

    it('reverte para anterior ou nenhum, repete desfazer com idempotência e devolve conflito 409 sem apagar mudança nova', async () => {
        const owner = await harness.signUp('desfazer');
        await commit(owner, DECEMBER_NO_INCOME_COMPLETE);
        await harness.call(owner.token, 'PUT', COVERAGE, { month: '2025-12', confirmed: true, expectedRevision: null });

        const firstIncome = await putPlan(owner, INCOME, '2025-12', 746_025, null);
        const firstGoal = await putPlan(owner, GOAL, '2025-12', 120_000, null);
        expect(firstIncome.status).toBe(200);
        expect(firstGoal.status).toBe(200);

        const revertedToNone = await undoPlan(owner, INCOME, firstIncome.body);
        expect(revertedToNone.status).toBe(200);
        expect(revertedToNone.body).toMatchObject({
            amountMinor: null,
            effectiveFrom: null,
            inherited: true,
            previousAmountMinor: 746_025,
            previousInherited: false,
            outcome: 'changed'
        });
        expect(await surplusOf(owner, '2025-12')).toMatchObject({
            status: 'no_income',
            savedMinor: null,
            income: { source: 'none', declaredMinor: null, declaredRevision: revertedToNone.body.revision },
            savingsGoal: { defined: true, amountMinor: 120_000, revision: firstGoal.body.revision }
        });

        const replay = await undoPlan(owner, INCOME, firstIncome.body);
        expect(replay.status).toBe(200);
        expect(replay.body).toMatchObject({ outcome: 'unchanged', inherited: true, revision: revertedToNone.body.revision });

        const second = await putPlan(owner, INCOME, '2025-12', 800_000, revertedToNone.body.revision);
        const newer = await putPlan(owner, INCOME, '2025-12', 900_000, second.body.revision);
        expect(newer.status).toBe(200);

        const conflict = await undoPlan(owner, INCOME, second.body);
        expect(conflict.status).toBe(409);
        expect(conflict.body).toMatchObject({
            type: 'summary.monthly_plan_conflict',
            status: 409,
            meta: { month: '2025-12', kind: 'income', revision: newer.body.revision }
        });
        expect(await surplusOf(owner, '2025-12')).toMatchObject({ incomeMinor: 900_000 });

        const restoredPrevious = await undoPlan(owner, INCOME, newer.body);
        expect(restoredPrevious.status).toBe(200);
        expect(restoredPrevious.body).toMatchObject({
            amountMinor: 800_000,
            inherited: false,
            previousAmountMinor: 900_000,
            previousInherited: false,
            outcome: 'changed'
        });
    });

    it('valida valores, autenticação, papel, isolamento entre empresas, exportação e exclusão em cascata', async () => {
        const owner = await harness.signUp('isolation-a');
        const other = await harness.signUp('isolation-b');
        const viewer = await asRole(harness, owner, 'viewer');

        for (const path of [INCOME, GOAL]) {
            expect((await harness.call(null, 'PUT', path, { month: '2025-12', amountMinor: 100_000, expectedRevision: null })).status).toBe(
                401
            );
            expect((await putPlan(viewer, path, '2025-12', 100_000, null)).status).toBe(403);
            expect((await putPlan(owner, path, '2025-12', 0, null)).status).toBe(400);
            expect((await putPlan(owner, path, '2025-12', -100, null)).status).toBe(400);
            expect((await putPlan(owner, path, '2025-12', 123.5, null)).status).toBe(400);
            expect((await putPlan(owner, path, '2025-12', MAX_DECLARED_INCOME_MINOR + 1, null)).status).toBe(400);
            expect((await putPlan(owner, path, '2025-12', 100_000, null, true)).status).toBe(400);
            expect((await harness.call(owner.token, 'PUT', path, { month: '2025-12', expectedRevision: null })).status).toBe(400);
            expect((await putPlan(owner, path, '2025-12', 100_000, 'invalid')).status).toBe(400);
            expect((await putPlan(owner, path, '2999-01', 100_000, null)).status).toBe(422);
            expect((await putPlan(owner, path, '1999-12', 100_000, null)).status).toBe(422);
        }

        const savedIncome = await putPlan(owner, INCOME, '2025-12', 780_000, null);
        await putPlan(owner, GOAL, '2025-12', 120_000, null);
        const revertedTemp = await putPlan(owner, INCOME, '2026-01', 900_000, savedIncome.body.revision);
        await undoPlan(owner, INCOME, revertedTemp.body);
        await putPlan(other, INCOME, '2025-12', 450_000, null);

        expect(await surplusOf(other, '2025-12')).toMatchObject({
            income: { declaredMinor: 450_000 },
            savingsGoal: { defined: false, amountMinor: null }
        });
        expect((await putPlan(other, INCOME, '2025-12', 999_999, savedIncome.body.revision)).status).toBe(409);
        expect(await surplusOf(owner, '2025-12')).toMatchObject({ income: { declaredMinor: 780_000 } });

        const exported = await harness.call<{ sections: { spending_monthly_plans: MonthlyPlanExportEntry[] } }>(
            owner.token,
            'GET',
            '/account/export'
        );
        expect(exported.status).toBe(200);
        expect(exported.body.sections.spending_monthly_plans).toEqual([
            { kind: 'income', effectiveFrom: '2025-12', amountMinor: 780_000 },
            { kind: 'savings_goal', effectiveFrom: '2025-12', amountMinor: 120_000 }
        ]);

        const deleted = await harness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email });
        expect(deleted.status).toBe(204);
        const ownerRows = await harness.pg.query<{ total: string }>(
            'SELECT count(*) AS total FROM "SpendingMonthlyPlans" WHERE "companyId" = $1',
            [owner.company.id]
        );
        const otherRows = await harness.pg.query<{ total: string }>(
            'SELECT count(*) AS total FROM "SpendingMonthlyPlans" WHERE "companyId" = $1',
            [other.company.id]
        );
        expect(Number(ownerRows.rows[0]?.total)).toBe(0);
        expect(Number(otherRows.rows[0]?.total)).toBe(1);
    });
});

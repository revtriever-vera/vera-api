import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { MonthlyPlansRepository } from '../repositories/monthly-plans.repository';
import {
    EffectiveMonthlyPlan,
    MonthlyPlanChange,
    MonthlyPlanExportEntry,
    MonthlyPlanKind,
    MonthlyPlanResult,
    MonthlyPlanRow,
    MonthlyPlanValue
} from './monthly-plan.types';
import { MonthlyPlanConflictError } from './spending-summary.errors';

function indexActive(rows: readonly MonthlyPlanRow[]): ReadonlyMap<string, MonthlyPlanRow> {
    const active: Map<string, MonthlyPlanRow> = new Map();
    for (const row of rows) {
        if (row.defined) {
            active.set(row.kind, row);
        }
    }
    return active;
}

function indexOwn(rows: readonly MonthlyPlanRow[], month: string): ReadonlyMap<string, MonthlyPlanRow> {
    const own: Map<string, MonthlyPlanRow> = new Map();
    for (const row of rows) {
        if (row.effectiveFrom === month) {
            own.set(row.kind, row);
        }
    }
    return own;
}

function amountOf(row: MonthlyPlanRow | null): number | null {
    const value: string | null = row?.amountMinor ?? null;
    return value === null ? null : Number(value);
}

function resolvePlanValue(active: MonthlyPlanRow | null, own: MonthlyPlanRow | null): MonthlyPlanValue {
    const revision: string | null = own?.revision ?? active?.revision ?? null;
    const amountMinor: number | null = amountOf(active);
    return {
        amountMinor,
        effectiveFrom: amountMinor === null ? null : (active?.effectiveFrom ?? null),
        revision
    };
}

function toExportEntry(row: MonthlyPlanRow): MonthlyPlanExportEntry {
    const kind: MonthlyPlanKind = row.kind === 'savings_goal' ? 'savings_goal' : 'income';
    return { kind, effectiveFrom: row.effectiveFrom, amountMinor: amountOf(row) };
}

function matchesOwn(own: MonthlyPlanRow, input: MonthlyPlanChange): boolean {
    if (input.inherit) {
        return !own.defined;
    }
    return own.defined && amountOf(own) === input.amountMinor;
}

function unchangedResult(
    input: MonthlyPlanChange,
    active: MonthlyPlanRow | null,
    ownDefined: boolean,
    revision: string | null
): MonthlyPlanResult {
    const amountMinor: number | null = amountOf(active);
    return {
        month: input.month,
        kind: input.kind,
        amountMinor,
        effectiveFrom: amountMinor === null ? null : (active?.effectiveFrom ?? null),
        inherited: !ownDefined,
        previousAmountMinor: ownDefined ? amountMinor : null,
        previousInherited: !ownDefined,
        revision,
        outcome: 'unchanged'
    };
}

function effectiveAfterSave(
    input: MonthlyPlanChange,
    inherited: MonthlyPlanRow | null,
    nextDefined: boolean,
    nextAmount: number | null,
    revision: string
): MonthlyPlanValue {
    if (!nextDefined) {
        const inheritedAmount: number | null = amountOf(inherited);
        return {
            amountMinor: inheritedAmount,
            effectiveFrom: inheritedAmount === null ? null : (inherited?.effectiveFrom ?? null),
            revision
        };
    }
    return {
        amountMinor: nextAmount,
        effectiveFrom: nextAmount === null ? null : input.month,
        revision
    };
}

function changedResult(
    input: MonthlyPlanChange,
    own: MonthlyPlanRow,
    effective: MonthlyPlanValue,
    nextDefined: boolean
): MonthlyPlanResult {
    return {
        month: input.month,
        kind: input.kind,
        amountMinor: effective.amountMinor,
        effectiveFrom: effective.effectiveFrom,
        inherited: !nextDefined,
        previousAmountMinor: own.defined ? amountOf(own) : null,
        previousInherited: !own.defined,
        revision: effective.revision,
        outcome: 'changed'
    };
}

@Injectable()
export class MonthlyPlanDomain {
    public constructor(private readonly plans: MonthlyPlansRepository) {}

    public async effective(month: string): Promise<EffectiveMonthlyPlan> {
        const rows: MonthlyPlanRow[] = await this.plans.findEffective(month);
        const activeByKind: ReadonlyMap<string, MonthlyPlanRow> = indexActive(rows);
        const ownByKind: ReadonlyMap<string, MonthlyPlanRow> = indexOwn(rows, month);
        return {
            income: resolvePlanValue(activeByKind.get('income') ?? null, ownByKind.get('income') ?? null),
            savingsGoal: resolvePlanValue(activeByKind.get('savings_goal') ?? null, ownByKind.get('savings_goal') ?? null)
        };
    }

    @UsingTransaction()
    public async change(input: MonthlyPlanChange): Promise<MonthlyPlanResult> {
        const own: MonthlyPlanRow = await this.plans.lock(input.kind, input.month);
        const inherited: MonthlyPlanRow | null = await this.plans.findLatestBefore(input.kind, input.month);
        const active: MonthlyPlanRow | null = own.defined ? own : inherited;
        const currentRevision: string | null = own.revision ?? active?.revision ?? null;
        if (matchesOwn(own, input)) {
            return unchangedResult(input, active, own.defined, currentRevision);
        }
        if (currentRevision !== input.expectedRevision) {
            throw new MonthlyPlanConflictError(input.month, input.kind, currentRevision);
        }
        const nextDefined: boolean = !input.inherit;
        const nextAmount: number | null = nextDefined ? input.amountMinor : null;
        const revision: string = await this.plans.saveValue(own.id, nextDefined, nextAmount);
        const effective: MonthlyPlanValue = effectiveAfterSave(input, inherited, nextDefined, nextAmount, revision);
        return changedResult(input, own, effective, nextDefined);
    }

    public async exportEntries(): Promise<MonthlyPlanExportEntry[]> {
        const rows: MonthlyPlanRow[] = await this.plans.listRecorded();
        return rows.map((row: MonthlyPlanRow): MonthlyPlanExportEntry => toExportEntry(row));
    }
}

import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { MonthlyPlansRepository } from '../repositories/monthly-plans.repository';
import {
    EffectiveMonthlyPlan,
    EMPTY_PLAN_VALUE,
    MonthlyPlanChange,
    MonthlyPlanExportEntry,
    MonthlyPlanKind,
    MonthlyPlanResult,
    MonthlyPlanRow,
    MonthlyPlanValue
} from './monthly-plan.types';
import { MonthlyPlanConflictError } from './spending-summary.errors';

function toPlanValue(row: MonthlyPlanRow | null): MonthlyPlanValue {
    if (row === null) {
        return EMPTY_PLAN_VALUE;
    }
    const amountMinor: number | null = row.amountMinor === null ? null : Number(row.amountMinor);
    return {
        amountMinor,
        effectiveFrom: amountMinor === null ? null : row.effectiveFrom,
        revision: row.revision
    };
}

function toExportEntry(row: MonthlyPlanRow): MonthlyPlanExportEntry {
    const kind: MonthlyPlanKind = row.kind === 'savings_goal' ? 'savings_goal' : 'income';
    return {
        kind,
        effectiveFrom: row.effectiveFrom,
        amountMinor: row.amountMinor === null ? null : Number(row.amountMinor)
    };
}

function unchangedResult(input: MonthlyPlanChange, effective: MonthlyPlanValue): MonthlyPlanResult {
    return {
        month: input.month,
        kind: input.kind,
        amountMinor: effective.amountMinor,
        effectiveFrom: effective.effectiveFrom,
        previousAmountMinor: effective.amountMinor,
        revision: effective.revision,
        outcome: 'unchanged'
    };
}

function changedResult(input: MonthlyPlanChange, previousAmountMinor: number | null, revision: string): MonthlyPlanResult {
    return {
        month: input.month,
        kind: input.kind,
        amountMinor: input.amountMinor,
        effectiveFrom: input.amountMinor === null ? null : input.month,
        previousAmountMinor,
        revision,
        outcome: 'changed'
    };
}

@Injectable()
export class MonthlyPlanDomain {
    public constructor(private readonly plans: MonthlyPlansRepository) {}

    public async effective(month: string): Promise<EffectiveMonthlyPlan> {
        const rows: MonthlyPlanRow[] = await this.plans.findEffective(month);
        const byKind: ReadonlyMap<string, MonthlyPlanRow> = new Map(
            rows.map((row: MonthlyPlanRow): [string, MonthlyPlanRow] => [row.kind, row])
        );
        return {
            income: toPlanValue(byKind.get('income') ?? null),
            savingsGoal: toPlanValue(byKind.get('savings_goal') ?? null)
        };
    }

    @UsingTransaction()
    public async change(input: MonthlyPlanChange): Promise<MonthlyPlanResult> {
        const own: MonthlyPlanRow = await this.plans.lock(input.kind, input.month);
        const effective: MonthlyPlanValue = await this.currentValue(own, input.kind, input.month);
        if (effective.amountMinor === input.amountMinor) {
            return unchangedResult(input, effective);
        }
        if (effective.revision !== input.expectedRevision) {
            throw new MonthlyPlanConflictError(input.month, input.kind, effective.revision);
        }
        const revision: string = await this.plans.saveValue(own.id, input.amountMinor);
        return changedResult(input, effective.amountMinor, revision);
    }

    public async exportEntries(): Promise<MonthlyPlanExportEntry[]> {
        const rows: MonthlyPlanRow[] = await this.plans.listRecorded();
        return rows.map((row: MonthlyPlanRow): MonthlyPlanExportEntry => toExportEntry(row));
    }

    private async currentValue(own: MonthlyPlanRow, kind: MonthlyPlanKind, month: string): Promise<MonthlyPlanValue> {
        if (own.revision !== null) {
            return toPlanValue(own);
        }
        const inherited: MonthlyPlanRow | null = await this.plans.findLatestBefore(kind, month);
        return toPlanValue(inherited);
    }
}

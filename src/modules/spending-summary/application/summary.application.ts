import { Injectable } from '@nestjs/common';
import { ConfirmationChange, ConfirmationResult } from '../domain/month-coverage.types';
import { MonthlyPlanChange, MonthlyPlanResult } from '../domain/monthly-plan.types';
import { MonthlySummary } from '../domain/spending-summary.types';
import { SpendingSummaryService } from '../services/spending-summary.service';

@Injectable()
export class SummaryApplication {
    public constructor(private readonly summary: SpendingSummaryService) {}

    public async get(month: string | undefined, includeSurplus: boolean = false): Promise<MonthlySummary> {
        return this.summary.build(month ?? null, includeSurplus);
    }

    public async confirm(input: ConfirmationChange): Promise<ConfirmationResult> {
        return this.summary.confirm(input);
    }

    public async changePlan(input: MonthlyPlanChange): Promise<MonthlyPlanResult> {
        return this.summary.changePlan(input);
    }
}

import { Injectable } from '@nestjs/common';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { MonthlyPlanDomain } from '../domain/monthly-plan.domain';
import { MonthlyPlanExportEntry } from '../domain/monthly-plan.types';

@Injectable()
export class MonthlyPlansAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'spending_monthly_plans';

    public constructor(private readonly plans: MonthlyPlanDomain) {
        super();
    }

    public async exportAll(): Promise<MonthlyPlanExportEntry[]> {
        return this.plans.exportEntries();
    }
}

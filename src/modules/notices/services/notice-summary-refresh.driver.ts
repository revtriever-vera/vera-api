import { Injectable } from '@nestjs/common';
import { RecurringRefreshPort } from '../../transactions/services/recurring-refresh.port';
import { NoticeSummaryScheduleService } from './notice-summary-schedule.service';

@Injectable()
export class NoticeSummaryRefreshDriver extends RecurringRefreshPort {
    public constructor(private readonly summaries: NoticeSummaryScheduleService) {
        super();
    }

    public async refresh(companyId: string): Promise<void> {
        await this.summaries.ensure(companyId);
    }
}

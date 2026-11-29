import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { NoticeSummaryScheduleService } from './notice-summary-schedule.service';

@Injectable()
export class NoticeSummaryBackfillTrigger implements OnApplicationBootstrap {
    public constructor(private readonly summaries: NoticeSummaryScheduleService) {}

    public async onApplicationBootstrap(): Promise<void> {
        await this.summaries.requestBackfill();
    }
}

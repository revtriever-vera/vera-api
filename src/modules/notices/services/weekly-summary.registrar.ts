import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { noticesConfig } from '../config/notices.config';
import { WEEKLY_SUMMARY_PRIORITY, WEEKLY_SUMMARY_TEMPLATE, WEEKLY_SUMMARY_TYPE } from '../domain/weekly-summary';
import { NoticeTypeRegistry } from './notice-type.registry';

@Injectable()
export class WeeklySummaryRegistrar implements OnModuleInit {
    public constructor(
        private readonly registry: NoticeTypeRegistry,
        @Inject(noticesConfig.KEY) private readonly config: ConfigType<typeof noticesConfig>
    ) {}

    public onModuleInit(): void {
        this.registry.register({
            type: WEEKLY_SUMMARY_TYPE,
            template: WEEKLY_SUMMARY_TEMPLATE,
            group: 'weekly_summary',
            priority: WEEKLY_SUMMARY_PRIORITY,
            listed: this.config.center.enabled
        });
    }
}

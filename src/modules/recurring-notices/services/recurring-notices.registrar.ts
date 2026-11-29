import { Injectable, OnModuleInit } from '@nestjs/common';
import { NoticeCenterService } from '../../notices/services/notice-center.service';
import { NoticeTypeRegistry } from '../../notices/services/notice-type.registry';
import { recurringDueLine } from '../domain/recurring-due-line';
import { NOTICE_TEMPLATES, NOTICE_TYPES } from '../domain/recurring-notices.types';

@Injectable()
export class RecurringNoticesRegistrar implements OnModuleInit {
    public constructor(
        private readonly registry: NoticeTypeRegistry,
        private readonly center: NoticeCenterService
    ) {}

    public onModuleInit(): void {
        this.registry.register({
            type: NOTICE_TYPES.week,
            template: NOTICE_TEMPLATES.week,
            group: 'weekly_summary',
            priority: 7,
            listed: !this.center.delivers()
        });
        this.registry.register({
            type: NOTICE_TYPES.due,
            template: NOTICE_TEMPLATES.due,
            group: 'bills',
            priority: 1,
            line: recurringDueLine
        });
    }
}

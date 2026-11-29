import { Injectable, OnModuleInit } from '@nestjs/common';
import type { NoticeGroup } from '../../notices/services/notice-type.registry';
import { NoticeCenterService } from '../../notices/services/notice-center.service';
import { NoticeTypeRegistry } from '../../notices/services/notice-type.registry';
import { WATCH_DIGEST_TEMPLATE, WATCH_NOTICE_TYPES } from '../domain/portfolio-agenda.types';
import { MONTHLY_REVIEW_NOTICE_TYPE, MONTHLY_REVIEW_TEMPLATE } from '../domain/monthly-review-notice';
import { WATCH_NOTICE_LINES } from '../domain/watch-notice-lines';
import { WEEKLY_CHANGES_NOTICE_TYPE, WEEKLY_CHANGES_TEMPLATE } from '../domain/weekly-changes';

interface WatchTypeOrder {
    readonly type: string;
    readonly group: NoticeGroup;
    readonly priority: number;
}

const WATCH_TYPE_ORDER: readonly WatchTypeOrder[] = [
    { type: WATCH_NOTICE_TYPES.fixedIncomeMaturitySoon, group: 'income_maturity', priority: 2 },
    { type: WATCH_NOTICE_TYPES.paymentToday, group: 'income_maturity', priority: 3 },
    { type: WATCH_NOTICE_TYPES.exDateTomorrow, group: 'portfolio_events', priority: 5 },
    { type: WATCH_NOTICE_TYPES.assemblySoon, group: 'portfolio_events', priority: 6 }
];

@Injectable()
export class PortfolioWatchNoticeRegistrar implements OnModuleInit {
    public constructor(
        private readonly registry: NoticeTypeRegistry,
        private readonly center: NoticeCenterService
    ) {}

    public onModuleInit(): void {
        for (const { type, group, priority } of WATCH_TYPE_ORDER) {
            this.registry.register({ type, template: WATCH_DIGEST_TEMPLATE, group, priority, line: WATCH_NOTICE_LINES[type] });
        }
        this.registry.register({
            type: WEEKLY_CHANGES_NOTICE_TYPE,
            template: WEEKLY_CHANGES_TEMPLATE,
            group: 'weekly_summary',
            priority: 8,
            listed: !this.center.delivers()
        });
        this.registry.register({
            type: MONTHLY_REVIEW_NOTICE_TYPE,
            template: MONTHLY_REVIEW_TEMPLATE,
            group: 'monthly_review',
            priority: 9
        });
    }
}

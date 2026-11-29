import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { NoticeCenterService } from '../../notices/services/notice-center.service';
import { NoticeService } from '../../notices/services/notice.service';
import { recurringNoticesConfig } from '../config/recurring-notices.config';
import { recurringDueData } from '../domain/recurring-due-line';
import { duePropsOf, DueProps } from '../domain/notice-props';
import { NOTICE_TYPES } from '../domain/recurring-notices.types';
import { RecurringNoticesLogService } from './recurring-notices-log.service';

type NoticeOutcome = Awaited<ReturnType<NoticeService['notify']>>;
type NoticeRequest = Parameters<NoticeService['notify']>[1];

export interface DueNotice {
    readonly userId: string;
    readonly key: string;
    readonly date: string;
    readonly due: DueProps;
}

@Injectable()
export class RecurringNoticeSenderService {
    public constructor(
        private readonly notices: NoticeService,
        private readonly center: NoticeCenterService,
        private readonly logs: RecurringNoticesLogService,
        @Inject(recurringNoticesConfig.KEY) private readonly config: ConfigType<typeof recurringNoticesConfig>
    ) {}

    /** Com a central entregando, as contas da semana saem no resumo semanal e este e-mail não sai mais. */
    public replacedBySummary(): boolean {
        return this.center.delivers();
    }

    public async sendWeek(companyId: string, key: string, props: Readonly<Record<string, string>>): Promise<void> {
        await this.deliver(companyId, { type: NOTICE_TYPES.week, key, props });
    }

    public async sendDue(companyId: string, notice: DueNotice): Promise<void> {
        if (!this.center.delivers()) {
            await this.deliver(companyId, {
                type: NOTICE_TYPES.due,
                key: notice.key,
                userId: notice.userId,
                props: duePropsOf(notice.due)
            });
        }
        const outcome: { raised: number; skipped: number } = await this.center.raise(companyId, {
            type: NOTICE_TYPES.due,
            key: notice.key,
            userId: notice.userId,
            data: recurringDueData(notice.due),
            expiresOn: notice.date
        });
        this.logs.raised(NOTICE_TYPES.due, outcome.raised, outcome.skipped);
    }

    private async deliver(companyId: string, request: NoticeRequest): Promise<void> {
        const outcome: NoticeOutcome = await this.notices.notify(companyId, {
            ...request,
            props: { ...request.props, appUrl: this.config.APP_URL }
        });
        this.logs.delivered(request.type, outcome.sent, outcome.skipped);
    }
}

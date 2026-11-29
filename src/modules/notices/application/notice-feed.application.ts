import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { IdUtil } from '../../../shared/utils/id.util';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { MemberRecipient, MemberRecipientsService } from '../../identity/services/member-recipients.service';
import { noticesConfig } from '../config/notices.config';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { noticeDataOf } from '../domain/notice-message-compose';
import { NoticesDevRouteDisabledError } from '../domain/notices.errors';
import { NOTICE_STATUSES, NoticeLine, NoticeLineRenderer, NoticeRow, RaiseOutcome } from '../domain/notices.types';
import { DEV_NOTICE_TYPE } from '../services/dev-notice.registrar';
import { NoticeCenterService } from '../services/notice-center.service';
import { NoticeClock } from '../services/notice-clock.service';
import { NoticeTypeRegistry } from '../services/notice-type.registry';
import { DevNoticeInput, NoticeFeedItemView, NoticeFeedSeenView, NoticeFeedView } from '../validation/notices.schemas';

const FEED_DAYS: number = 30;
const DAY_MS: number = 86_400_000;

function safePath(path: string): string {
    return path.startsWith('/') && !path.startsWith('//') ? path : '/';
}

@Injectable()
export class NoticeFeedApplication {
    public constructor(
        private readonly items: NoticeItemDomain,
        private readonly types: NoticeTypeRegistry,
        private readonly center: NoticeCenterService,
        private readonly timezones: CompanyTimezoneService,
        private readonly recipients: MemberRecipientsService,
        private readonly clock: NoticeClock,
        private readonly context: AppContext,
        @Inject(noticesConfig.KEY) private readonly config: ConfigType<typeof noticesConfig>
    ) {}

    public async list(): Promise<NoticeFeedView> {
        const since: Date = new Date(this.clock.now().getTime() - FEED_DAYS * DAY_MS);
        const userId: string = this.session().userId ?? '';
        const person: MemberRecipient | null = await this.recipients.find(userId);
        const locale: AppLocale = person?.locale ?? this.session().locale;
        const rows: NoticeRow[] = await this.items.feedOf(userId, since);
        const items: NoticeFeedItemView[] = rows.flatMap((row: NoticeRow): NoticeFeedItemView[] => this.itemOf(row, locale));
        return { items, unseen: items.filter((item: NoticeFeedItemView): boolean => !item.seen).length };
    }

    public async markSeen(): Promise<NoticeFeedSeenView> {
        return { seen: await this.items.markSeen(this.session().userId ?? '', this.clock.now()) };
    }

    public async raiseTest(input: DevNoticeInput): Promise<RaiseOutcome> {
        if (!this.config.NOTICES_DEV_ROUTES) {
            throw new NoticesDevRouteDisabledError();
        }
        const expiresOn: string = input.expiresOn ?? (await this.timezones.todayInCompany(this.clock.now()));
        return this.center.raise(this.session().companyId ?? '', {
            type: DEV_NOTICE_TYPE,
            key: IdUtil.newId(),
            data: { text: input.text, path: input.path },
            expiresOn,
            priority: input.priority
        });
    }

    private itemOf(row: NoticeRow, locale: AppLocale): NoticeFeedItemView[] {
        const line: NoticeLineRenderer | null = this.types.lineOf(row.type);
        if (line === null) {
            return [];
        }
        const rendered: NoticeLine = line(noticeDataOf(row), locale);
        return [
            {
                id: row.id,
                type: row.type,
                text: rendered.text,
                path: safePath(rendered.path),
                createdAt: row.createdAt.toISOString(),
                sent: row.status === NOTICE_STATUSES.sent,
                seen: row.seenAt !== null
            }
        ];
    }

    private session(): AppContextData {
        return this.context.get();
    }
}

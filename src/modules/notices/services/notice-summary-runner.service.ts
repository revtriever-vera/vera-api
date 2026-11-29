import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { AppLocale } from '../../../shared/i18n/locale';
import { DateUtil } from '../../../shared/utils/date.util';
import { MemberRecipient } from '../../identity/services/member-recipients.service';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { NoticeMessageDomain } from '../domain/notice-message.domain';
import { ComposedMessage, composeMessage, LineSource } from '../domain/notice-message-compose';
import { DeliveryPlan, planDelivery } from '../domain/notice-plan';
import {
    channelOrEmail,
    DispatchResult,
    MESSAGE_KINDS,
    MESSAGE_STATUSES,
    NOTICE_CHANNELS,
    NoticeChannel,
    NoticeLineRenderer,
    NoticeMessageRow,
    NoticeRow,
    NoticeSummaryChain
} from '../domain/notices.types';
import {
    alsoThisWeekLine,
    composeSummary,
    linesOfBody,
    SUMMARY_LOOKBACK_DAYS,
    SUMMARY_SLOT,
    SummaryLine,
    SummaryOutcome,
    summarySlotOn
} from '../domain/weekly-summary';
import { NoticeAudienceService } from './notice-audience.service';
import { NoticeDispatcher, OutgoingNoticeMessage } from './notice-dispatcher.service';
import { NoticeMoment } from './notice-schedule.service';
import { NoticeSummaryScheduleService } from './notice-summary-schedule.service';
import { NoticesLogService } from './notices-log.service';
import { NoticeTypeRegistry } from './notice-type.registry';
import { WeeklySummaryLinesService } from './weekly-summary-lines.service';

export interface SummaryRunOutcome {
    readonly deferUntil: Date | null;
}

interface SummaryRun extends NoticeMoment {
    readonly companyId: string;
    readonly date: string;
}

interface RecipientSummary {
    readonly run: SummaryRun;
    readonly recipient: MemberRecipient;
}

const NO_DEFER: SummaryRunOutcome = { deferUntil: null };

@Injectable()
export class NoticeSummaryRunner {
    public constructor(
        private readonly items: NoticeItemDomain,
        private readonly messages: NoticeMessageDomain,
        private readonly types: NoticeTypeRegistry,
        private readonly audience: NoticeAudienceService,
        private readonly dispatcher: NoticeDispatcher,
        private readonly summaries: NoticeSummaryScheduleService,
        private readonly lines: WeeklySummaryLinesService,
        private readonly logs: NoticesLogService
    ) {}

    @AsCompany()
    public async run(companyId: string, date: string): Promise<SummaryRunOutcome> {
        if (!this.summaries.settings.enabled) {
            this.logs.summarySkipped(date, 'delivery_disabled');
            return NO_DEFER;
        }
        const chain: NoticeSummaryChain | null = await this.summaries.current();
        if (chain === null || (chain.lastRunOn ?? '') >= date) {
            this.logs.summarySkipped(date, 'already_ran');
            return NO_DEFER;
        }
        return this.runAt(companyId, chain, date);
    }

    private async runAt(companyId: string, chain: NoticeSummaryChain, date: string): Promise<SummaryRunOutcome> {
        const moment: NoticeMoment = await this.summaries.moment();
        const slot: Date = summarySlotOn(moment.timeZone, date).at;
        if (moment.now.getTime() < slot.getTime()) {
            return { deferUntil: slot };
        }
        if (moment.today !== date || !this.summaries.isOpen(moment)) {
            await this.summaries.skipRun(companyId, chain, date);
            this.logs.summarySkipped(date, 'stale');
            return NO_DEFER;
        }
        await this.runFor({ ...moment, companyId, date }, chain);
        return NO_DEFER;
    }

    @AsCompany()
    public async abandon(companyId: string, date: string, error: unknown): Promise<void> {
        const chain: NoticeSummaryChain | null = await this.summaries.current();
        if (chain !== null && (chain.lastRunOn ?? '') < date) {
            await this.summaries.skipRun(companyId, chain, date);
        }
        this.logs.summaryAbandoned(date, error);
    }

    public async backfill(): Promise<number> {
        return this.summaries.backfillAll();
    }

    @UsingTransaction()
    public async rerouteToEmail(companyId: string, message: NoticeMessageRow, recipient: MemberRecipient): Promise<boolean> {
        if (!(await this.messages.rerouteToEmail(message.id))) {
            return false;
        }
        await this.items.rechannelMessage(message.id, NOTICE_CHANNELS.email);
        const composed: ComposedMessage = { ...composeSummary([], linesOfBody(message.body)), title: message.title, body: message.body };
        await this.dispatcher.sendEmail(this.outgoingOf({ companyId, localDate: message.localDate, recipient }, message.id, composed));
        return true;
    }

    private async runFor(run: SummaryRun, chain: NoticeSummaryChain): Promise<void> {
        const byLocale: Map<AppLocale, SummaryLine[]> = new Map();
        const counts: Record<SummaryOutcome, number> = { sent: 0, notices_only: 0, empty: 0 };
        const noticesOnly: string[] = [];
        for (const recipient of await this.audience.summaryRecipients()) {
            const outcome: SummaryOutcome = await this.sendTo({ run, recipient }, await this.moduleLines(run, recipient.locale, byLocale));
            counts[outcome] += 1;
            if (outcome === 'notices_only') {
                noticesOnly.push(recipient.userId);
            }
        }
        const plan: { readonly emptyWeeks: number; readonly next: string | null } = await this.summaries.finishRun(
            run.companyId,
            chain,
            run.date,
            counts.sent + counts.notices_only > 0
        );
        for (const userId of noticesOnly) {
            await this.summaries.deliverSoon(run.companyId, userId, run);
        }
        this.logs.summaryRan(run.date, { ...counts, emptyWeeks: plan.emptyWeeks, next: plan.next });
    }

    private async moduleLines(run: SummaryRun, locale: AppLocale, cache: Map<AppLocale, SummaryLine[]>): Promise<SummaryLine[]> {
        const cached: SummaryLine[] | undefined = cache.get(locale);
        if (cached !== undefined) {
            return cached;
        }
        const lines: SummaryLine[] = await this.lines.linesFor({
            companyId: run.companyId,
            date: run.date,
            timeZone: run.timeZone,
            locale,
            now: run.now
        });
        cache.set(locale, lines);
        return lines;
    }

    private async sendTo(target: RecipientSummary, moduleLines: readonly SummaryLine[]): Promise<SummaryOutcome> {
        const existing: NoticeMessageRow | null = await this.messages.summaryOn(target.recipient.userId, target.run.date, SUMMARY_SLOT);
        if (existing !== null) {
            await this.resume(target, existing);
            return 'sent';
        }
        const plan: DeliveryPlan = await this.noticesPlanOf(target);
        const extra: SummaryLine[] = [...moduleLines, ...(await this.alsoLine(target))];
        if (extra.length === 0) {
            return plan.send.length > 0 ? 'notices_only' : 'empty';
        }
        await this.sendNew(target, plan, extra);
        return 'sent';
    }

    private async noticesPlanOf(target: RecipientSummary): Promise<DeliveryPlan> {
        const pending: NoticeRow[] = await this.items.pendingOfUser(target.recipient.userId);
        return planDelivery({
            today: target.run.today,
            pending: pending.filter((row: NoticeRow): boolean => this.sourceOf(row.type) !== null),
            sentToday: 0,
            sentInWeek: 0,
            settings: this.summaries.settings
        });
    }

    private async sendNew(target: RecipientSummary, plan: DeliveryPlan, extra: readonly SummaryLine[]): Promise<void> {
        const notices: ComposedMessage = composeMessage(plan.send, (type: string) => this.sourceOf(type), target.recipient.locale);
        const composed: ComposedMessage = composeSummary(notices.lines, extra);
        const channel: NoticeChannel = await this.dispatcher.channelFor(target.recipient);
        const message: NoticeMessageRow | null = await this.prepare(target, plan, composed, channel);
        if (message !== null) {
            await this.dispatch(target, message.id, composed, channel);
        }
    }

    private async alsoLine(target: RecipientSummary): Promise<SummaryLine[]> {
        const since: Date = DateUtil.addDays(target.run.now, -SUMMARY_LOOKBACK_DAYS);
        const line: SummaryLine | null = alsoThisWeekLine(
            await this.items.countListOnlySince(target.recipient.userId, since),
            target.recipient.locale
        );
        return line === null ? [] : [line];
    }

    private async resume(target: RecipientSummary, message: NoticeMessageRow): Promise<void> {
        if (message.status !== MESSAGE_STATUSES.prepared) {
            return;
        }
        const composed: ComposedMessage = { ...composeSummary([], linesOfBody(message.body)), title: message.title, body: message.body };
        await this.dispatch(target, message.id, composed, channelOrEmail(message.channel));
    }

    @UsingTransaction()
    private async prepare(
        target: RecipientSummary,
        plan: DeliveryPlan,
        composed: ComposedMessage,
        channel: NoticeChannel
    ): Promise<NoticeMessageRow | null> {
        const noticeIds: string[] = plan.send.map((row: NoticeRow): string => row.id);
        const message: NoticeMessageRow | null = await this.messages.prepare({
            userId: target.recipient.userId,
            kind: MESSAGE_KINDS.summary,
            localDate: target.run.date,
            slot: SUMMARY_SLOT,
            channel,
            title: composed.title,
            body: composed.body,
            noticeIds
        });
        if (message === null) {
            return null;
        }
        await this.items.markSent(noticeIds, { messageId: message.id, channel, sentOn: target.run.date });
        await this.items.expire(plan.expired);
        for (const decision of plan.listOnly) {
            await this.items.keepInList(decision.ids, decision.reason);
        }
        return message;
    }

    @UsingTransaction()
    private async dispatch(target: RecipientSummary, messageId: string, composed: ComposedMessage, channel: NoticeChannel): Promise<void> {
        const outgoing: OutgoingNoticeMessage = this.outgoingOf(
            { companyId: target.run.companyId, localDate: target.run.date, recipient: target.recipient },
            messageId,
            composed
        );
        const result: DispatchResult = await this.dispatcher.send(channel, outgoing);
        await this.messages.delivered(messageId, result);
        if (result.channel !== channel) {
            await this.items.rechannelMessage(messageId, result.channel);
        }
        this.logs.delivered(target.recipient.userId, messageId, result.channel, composed.lines.length);
    }

    private outgoingOf(
        where: { readonly companyId: string; readonly localDate: string; readonly recipient: MemberRecipient },
        messageId: string,
        composed: ComposedMessage
    ): OutgoingNoticeMessage {
        return {
            messageId,
            companyId: where.companyId,
            kind: MESSAGE_KINDS.summary,
            localDate: where.localDate,
            recipient: where.recipient,
            title: composed.title,
            body: composed.body,
            lines: composed.lines
        };
    }

    private sourceOf(type: string): LineSource | null {
        const line: NoticeLineRenderer | null = this.types.lineOf(type);
        return line === null ? null : { line, group: this.types.require(type).group };
    }
}

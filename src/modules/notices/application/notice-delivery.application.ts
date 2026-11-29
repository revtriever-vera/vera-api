import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { MemberRecipient } from '../../identity/services/member-recipients.service';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { NoticeMessageDomain, MessageCounts } from '../domain/notice-message.domain';
import { ComposedLine, ComposedMessage, composeMessage, LineSource } from '../domain/notice-message-compose';
import { DeliveryPlan, ListOnlyDecision, planDelivery } from '../domain/notice-plan';
import { shiftDate } from '../domain/notice-window';
import {
    channelOrEmail,
    DeliverySlot,
    DispatchResult,
    LIST_ONLY_REASONS,
    MESSAGE_KINDS,
    MESSAGE_STATUSES,
    NOTICE_CHANNELS,
    NoticeChannel,
    NoticeLineRenderer,
    NoticeMessageRow,
    NoticeRow
} from '../domain/notices.types';
import { NoticeAudienceService } from '../services/notice-audience.service';
import { NoticeDispatcher, OutgoingNoticeMessage } from '../services/notice-dispatcher.service';
import { NoticeMoment, NoticeScheduleService } from '../services/notice-schedule.service';
import { NoticeSummaryRunner, SummaryRunOutcome } from '../services/notice-summary-runner.service';
import { NoticesLogService } from '../services/notices-log.service';
import { NoticeTypeRegistry } from '../services/notice-type.registry';

const WEEK_LOOKBACK_DAYS: number = 6;
const DAY_MS: number = 86_400_000;

interface DeliveryRun extends NoticeMoment {
    readonly companyId: string;
    readonly userId: string;
}

export interface DeliveryOutcome {
    readonly deferUntil: Date | null;
}

interface RecipientRun extends DeliveryRun {
    readonly recipient: MemberRecipient;
}

function notFailed(row: NoticeMessageRow): boolean {
    return row.status !== MESSAGE_STATUSES.failed;
}

function isDue(row: NoticeRow, today: string): boolean {
    return row.deliverOn === null || row.deliverOn <= today;
}

@Injectable()
export class NoticeDeliveryApplication {
    public constructor(
        private readonly items: NoticeItemDomain,
        private readonly messages: NoticeMessageDomain,
        private readonly types: NoticeTypeRegistry,
        private readonly dispatcher: NoticeDispatcher,
        private readonly schedule: NoticeScheduleService,
        private readonly audience: NoticeAudienceService,
        private readonly summaries: NoticeSummaryRunner,
        private readonly logs: NoticesLogService
    ) {}

    public async runSummary(companyId: string, date: string): Promise<SummaryRunOutcome> {
        return this.summaries.run(companyId, date);
    }

    public async abandonSummary(companyId: string, date: string, error: unknown): Promise<void> {
        await this.summaries.abandon(companyId, date, error);
    }

    public async backfillSummaries(): Promise<number> {
        return this.summaries.backfill();
    }

    @AsCompany()
    public async deliver(companyId: string, userId: string, date: string): Promise<DeliveryOutcome> {
        const run: DeliveryRun = await this.runOf(companyId, userId);
        await this.cleanup(run);
        const recipient: MemberRecipient | null = await this.audience.recipient(userId);
        if (recipient === null) {
            this.logs.deferred(userId, date, 'member_gone');
            return { deferUntil: null };
        }
        if (await this.audience.isPaused(userId)) {
            await this.holdForPause(run);
            return { deferUntil: null };
        }
        if (this.schedule.settings.enabled && !this.schedule.isOpen(run)) {
            this.logs.deferred(userId, date, 'outside_window');
            return { deferUntil: this.schedule.nextSlot(run).at };
        }
        await this.resumePrepared({ ...run, recipient });
        await this.settleUnlessSummary({ ...run, recipient }, date);
        return { deferUntil: null };
    }

    private async settleUnlessSummary(run: RecipientRun, date: string): Promise<void> {
        if (await this.audience.awaitsSummary(run.userId, run.today)) {
            this.logs.deferred(run.userId, date, 'summary_pending');
            return;
        }
        await this.settle(run);
    }

    private async holdForPause(run: DeliveryRun): Promise<void> {
        let held: number = 0;
        for (const message of await this.preparedToday(run)) {
            await this.messages.failed(message.id);
            held += await this.items.unsendMessage(message.id, LIST_ONLY_REASONS.paused);
        }
        const due: NoticeRow[] = (await this.items.pendingOfUser(run.userId)).filter((row: NoticeRow): boolean => isDue(row, run.today));
        held += await this.items.keepInList(
            due.map((row: NoticeRow): string => row.id),
            LIST_ONLY_REASONS.paused
        );
        this.logs.heldByPause(run.userId, held);
    }

    @AsCompany()
    public async abandon(companyId: string, userId: string, date: string, error: unknown): Promise<void> {
        const run: DeliveryRun = await this.runOf(companyId, userId);
        for (const message of await this.preparedToday(run)) {
            await this.messages.failed(message.id);
            await this.items.unsendMessage(message.id, LIST_ONLY_REASONS.failed);
        }
        const due: NoticeRow[] = (await this.items.pendingOfUser(userId)).filter((row: NoticeRow): boolean => isDue(row, run.today));
        await this.items.keepInList(
            due.map((row: NoticeRow): string => row.id),
            LIST_ONLY_REASONS.failed
        );
        this.logs.abandoned(userId, date, error);
    }

    private async runOf(companyId: string, userId: string): Promise<DeliveryRun> {
        return { ...(await this.schedule.moment()), companyId, userId };
    }

    private async cleanup(run: DeliveryRun): Promise<void> {
        const cutoff: Date = new Date(run.now.getTime() - this.schedule.settings.retentionDays * DAY_MS);
        await this.items.removeOlderThan(run.userId, cutoff);
        await this.messages.removeOlderThan(run.userId, cutoff);
    }

    private async preparedToday(run: DeliveryRun): Promise<NoticeMessageRow[]> {
        const counts: MessageCounts = await this.messages.countsOf(run.userId, MESSAGE_KINDS.notice, run.today, run.today);
        return counts.today.filter((row: NoticeMessageRow): boolean => row.status === MESSAGE_STATUSES.prepared);
    }

    private async resumePrepared(run: RecipientRun): Promise<void> {
        for (const message of await this.preparedToday(run)) {
            const rows: NoticeRow[] = await this.items.ofMessage(message.id);
            const composed: ComposedMessage = composeMessage(rows, (type: string) => this.sourceOf(type), run.recipient.locale);
            await this.dispatch(run, message.id, composed, channelOrEmail(message.channel));
        }
    }

    private async settle(run: RecipientRun): Promise<void> {
        const counts: MessageCounts = await this.messages.countsOf(
            run.userId,
            MESSAGE_KINDS.notice,
            shiftDate(run.today, -WEEK_LOOKBACK_DAYS),
            run.today
        );
        const plan: DeliveryPlan = planDelivery({
            today: run.today,
            pending: await this.composablePending(run.userId),
            sentToday: counts.today.filter(notFailed).length + (await this.messages.summariesToday(run.userId, run.today)),
            sentInWeek: counts.week,
            settings: this.schedule.settings
        });
        await this.applyPlan(run, plan);
        if (plan.send.length > 0) {
            await this.sendNew(run, plan.send, counts.today.length);
        }
    }

    private async composablePending(userId: string): Promise<NoticeRow[]> {
        const pending: NoticeRow[] = await this.items.pendingOfUser(userId);
        const orphans: NoticeRow[] = pending.filter((row: NoticeRow): boolean => this.sourceOf(row.type) === null);
        await this.items.keepInList(
            orphans.map((row: NoticeRow): string => row.id),
            LIST_ONLY_REASONS.failed
        );
        return pending.filter((row: NoticeRow): boolean => this.sourceOf(row.type) !== null);
    }

    private async applyPlan(run: DeliveryRun, plan: DeliveryPlan): Promise<void> {
        await this.items.expire(plan.expired);
        for (const decision of plan.listOnly) {
            await this.items.keepInList(decision.ids, decision.reason);
        }
        if (plan.tomorrow.length > 0) {
            const slot: DeliverySlot = this.schedule.tomorrowSlot(run);
            await this.items.postpone(plan.tomorrow, slot.date);
            await this.schedule.schedule(run.companyId, run.userId, slot, run);
        }
        this.logs.settled(run.userId, {
            expired: plan.expired.length,
            listOnly: plan.listOnly.reduce((total: number, decision: ListOnlyDecision): number => total + decision.ids.length, 0),
            tomorrow: plan.tomorrow.length,
            sending: plan.send.length
        });
    }

    private async sendNew(run: RecipientRun, rows: readonly NoticeRow[], slot: number): Promise<void> {
        const composed: ComposedMessage = composeMessage(rows, (type: string) => this.sourceOf(type), run.recipient.locale);
        const channel: NoticeChannel = await this.dispatcher.channelFor(run.recipient);
        const message: NoticeMessageRow | null = await this.prepare(run, composed, channel, slot);
        if (message !== null) {
            await this.dispatch(run, message.id, composed, channel);
        }
    }

    @UsingTransaction()
    private async prepare(
        run: DeliveryRun,
        composed: ComposedMessage,
        channel: NoticeChannel,
        slot: number
    ): Promise<NoticeMessageRow | null> {
        const noticeIds: string[] = composed.lines.map((line: ComposedLine): string => line.noticeId);
        const message: NoticeMessageRow | null = await this.messages.prepare({
            userId: run.userId,
            kind: MESSAGE_KINDS.notice,
            localDate: run.today,
            slot,
            channel,
            title: composed.title,
            body: composed.body,
            noticeIds
        });
        if (message !== null) {
            await this.items.markSent(noticeIds, { messageId: message.id, channel, sentOn: run.today });
        }
        return message;
    }

    @UsingTransaction()
    private async dispatch(run: RecipientRun, messageId: string, composed: ComposedMessage, channel: NoticeChannel): Promise<void> {
        const result: DispatchResult = await this.dispatcher.send(channel, this.outgoingOf(run, messageId, run.today, composed));
        await this.messages.delivered(messageId, result);
        if (result.channel !== channel) {
            await this.items.rechannelMessage(messageId, result.channel);
        }
        this.logs.delivered(run.userId, messageId, result.channel, composed.lines.length);
    }

    @AsCompany()
    public async onWhatsAppFailed(companyId: string, providerMessageId: string): Promise<void> {
        const message: NoticeMessageRow | null = await this.messages.ofProviderMessage(providerMessageId);
        if (message?.channel !== NOTICE_CHANNELS.whatsapp) {
            return;
        }
        const recipient: MemberRecipient | null = await this.audience.recipient(message.userId);
        if (recipient === null) {
            return;
        }
        if (message.kind === MESSAGE_KINDS.summary) {
            if (await this.summaries.rerouteToEmail(companyId, message, recipient)) {
                this.logs.whatsappFailed(message.userId, message.id);
            }
            return;
        }
        const run: RecipientRun = { ...(await this.runOf(companyId, message.userId)), recipient };
        const rows: NoticeRow[] = await this.items.ofMessage(message.id);
        const composed: ComposedMessage = composeMessage(rows, (type: string) => this.sourceOf(type), recipient.locale);
        if (await this.rerouteToEmail(run, message, composed)) {
            this.logs.whatsappFailed(message.userId, message.id);
        }
    }

    @UsingTransaction()
    private async rerouteToEmail(run: RecipientRun, message: NoticeMessageRow, composed: ComposedMessage): Promise<boolean> {
        if (composed.lines.length === 0 || !(await this.messages.rerouteToEmail(message.id))) {
            return false;
        }
        await this.items.rechannelMessage(message.id, NOTICE_CHANNELS.email);
        await this.dispatcher.sendEmail(this.outgoingOf(run, message.id, message.localDate, composed));
        return true;
    }

    private outgoingOf(run: RecipientRun, messageId: string, localDate: string, composed: ComposedMessage): OutgoingNoticeMessage {
        return {
            messageId,
            companyId: run.companyId,
            kind: MESSAGE_KINDS.notice,
            localDate,
            recipient: run.recipient,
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

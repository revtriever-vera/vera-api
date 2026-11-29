import { Injectable } from '@nestjs/common';
import { MemberRecipient, MemberRecipientsService } from '../../identity/services/member-recipients.service';
import { NoticePauseDomain } from '../domain/notice-pause.domain';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { NoticeSummaryChainDomain } from '../domain/notice-summary-chain.domain';
import { pendingRunOf, WEEKLY_SUMMARY_TYPE } from '../domain/weekly-summary';
import { NoticeClock } from './notice-clock.service';

@Injectable()
export class NoticeAudienceService {
    public constructor(
        private readonly preferences: NoticePreferenceDomain,
        private readonly pauses: NoticePauseDomain,
        private readonly clock: NoticeClock,
        private readonly recipients: MemberRecipientsService,
        private readonly chains: NoticeSummaryChainDomain
    ) {}

    public async optedOutUserIds(type: string): Promise<Set<string>> {
        return this.preferences.disabledUserIds(type);
    }

    public async excludedUserIds(type: string): Promise<Set<string>> {
        const optedOut: Set<string> = await this.optedOutUserIds(type);
        return new Set([...optedOut, ...(await this.pausedUserIds())]);
    }

    public async pausedUserIds(): Promise<Set<string>> {
        return this.pauses.pausedUserIds(this.clock.now());
    }

    public async isPaused(userId: string): Promise<boolean> {
        return this.pauses.isPaused(userId, this.clock.now());
    }

    public async pausedUntilOf(userId: string): Promise<Date | null> {
        return this.pauses.pausedUntilOf(userId, this.clock.now());
    }

    public async pause(userId: string): Promise<Date> {
        return this.pauses.pause(userId, this.clock.now());
    }

    public async resume(userId: string): Promise<void> {
        await this.pauses.resume(userId, this.clock.now());
    }

    public async recipient(userId: string): Promise<MemberRecipient | null> {
        return this.recipients.find(userId);
    }

    public async summaryRecipients(): Promise<MemberRecipient[]> {
        const excluded: Set<string> = await this.excludedUserIds(WEEKLY_SUMMARY_TYPE);
        return (await this.recipients.list()).filter((member: MemberRecipient): boolean => !excluded.has(member.userId));
    }

    /** Verdadeiro quando o resumo da conta sai hoje e ainda não saiu, e a pessoa o recebe: a entrega do dia espera por ele. */
    public async awaitsSummary(userId: string, today: string): Promise<boolean> {
        if (pendingRunOf(await this.chains.current(), today) !== today) {
            return false;
        }
        return !(await this.excludedUserIds(WEEKLY_SUMMARY_TYPE)).has(userId);
    }
}

import { Injectable } from '@nestjs/common';
import { MailerPort } from '../../../core/mail/mailer.port';
import { MemberRecipient } from '../../identity/services/member-recipients.service';
import { ComposedLine } from '../domain/notice-message-compose';
import { NOTICE_CHANNELS, NoticeChannel, NoticeGroup, NoticeMessageKind } from '../domain/notices.types';
import { NOTICES_DAILY_LINES_PROP, NOTICES_DAILY_STOPS_PROP, NOTICES_DAILY_TEMPLATE } from '../templates/notices-daily.templates';
import { NoticesDailyLines, NoticesDailyStops } from '../validation/notices.schemas';
import { UnsubscribeLinkService } from './unsubscribe-link.service';

export interface OutgoingNoticeMessage {
    readonly messageId: string;
    readonly companyId: string;
    readonly kind: NoticeMessageKind;
    readonly recipient: MemberRecipient;
    readonly title: string;
    readonly body: string;
    readonly lines: readonly ComposedLine[];
}

function typesByGroup(lines: readonly ComposedLine[]): Map<NoticeGroup, Set<string>> {
    const groups: Map<NoticeGroup, Set<string>> = new Map();
    for (const line of lines) {
        groups.set(line.group, new Set([...(groups.get(line.group) ?? []), line.type]));
    }
    return groups;
}

@Injectable()
export class NoticeDispatcher {
    public constructor(
        private readonly mailer: MailerPort,
        private readonly links: UnsubscribeLinkService
    ) {}

    public channelFor(_recipient: MemberRecipient): Promise<NoticeChannel> {
        return Promise.resolve(NOTICE_CHANNELS.email);
    }

    public async send(_channel: NoticeChannel, message: OutgoingNoticeMessage): Promise<void> {
        await this.sendEmail(message);
    }

    private async sendEmail(message: OutgoingNoticeMessage): Promise<void> {
        const { recipient } = message;
        const unsubscribeUrl: string = this.linkFor(message, [...new Set(message.lines.map((line: ComposedLine): string => line.type))]);
        await this.mailer.enqueue({
            template: NOTICES_DAILY_TEMPLATE,
            locale: recipient.locale,
            props: {
                firstName: recipient.firstName,
                [NOTICES_DAILY_LINES_PROP]: JSON.stringify(this.linesOf(message)),
                [NOTICES_DAILY_STOPS_PROP]: JSON.stringify(this.stopsOf(message)),
                unsubscribeUrl
            },
            to: { email: recipient.email, name: recipient.firstName },
            unsubscribeUrl,
            reference: `notice-message-${message.messageId}`
        });
    }

    private linesOf(message: OutgoingNoticeMessage): NoticesDailyLines {
        return message.lines.map((line: ComposedLine) => ({ text: line.text, url: `${this.links.appUrl()}${line.path}` }));
    }

    private stopsOf(message: OutgoingNoticeMessage): NoticesDailyStops {
        return [...typesByGroup(message.lines).entries()].map(([group, types]: [NoticeGroup, Set<string>]) => ({
            group,
            url: this.linkFor(message, [...types])
        }));
    }

    private linkFor(message: OutgoingNoticeMessage, types: readonly string[]): string {
        return this.links.urlFor({ companyId: message.companyId, userId: message.recipient.userId, type: types.join(',') });
    }
}

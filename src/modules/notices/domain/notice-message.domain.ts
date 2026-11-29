import { Injectable } from '@nestjs/common';
import { NoticeMessagesRepository } from '../repositories/notice-messages.repository';
import { DispatchResult, MESSAGE_KINDS, MESSAGE_STATUSES, NewNoticeMessage, NoticeMessageKind, NoticeMessageRow } from './notices.types';

export interface MessageCounts {
    readonly today: NoticeMessageRow[];
    readonly week: number;
}

function counts(row: NoticeMessageRow): boolean {
    return row.status !== MESSAGE_STATUSES.failed;
}

@Injectable()
export class NoticeMessageDomain {
    public constructor(private readonly messages: NoticeMessagesRepository) {}

    public async prepare(message: NewNoticeMessage): Promise<NoticeMessageRow | null> {
        return this.messages.prepare(message);
    }

    public async countsOf(userId: string, kind: NoticeMessageKind, from: string, today: string): Promise<MessageCounts> {
        const rows: NoticeMessageRow[] = await this.messages.ofUserBetween(userId, kind, from, today);
        return {
            today: rows.filter((row: NoticeMessageRow): boolean => row.localDate === today),
            week: rows.filter(counts).length
        };
    }

    public async summaryOn(userId: string, localDate: string, slot: number): Promise<NoticeMessageRow | null> {
        return this.messages.ofUserKindOn(userId, MESSAGE_KINDS.summary, localDate, slot);
    }

    public async summariesToday(userId: string, today: string): Promise<number> {
        return (await this.messages.ofUserBetween(userId, MESSAGE_KINDS.summary, today, today)).filter(counts).length;
    }

    public async delivered(id: string, result: DispatchResult): Promise<boolean> {
        return this.messages.deliver(id, result);
    }

    public async byId(id: string): Promise<NoticeMessageRow | null> {
        return this.messages.findById(id);
    }

    public async ofProviderMessage(providerMessageId: string): Promise<NoticeMessageRow | null> {
        return this.messages.ofProviderMessage(providerMessageId);
    }

    public async rerouteToEmail(id: string): Promise<boolean> {
        return this.messages.rerouteToEmail(id);
    }

    public async templatesOfUserBetween(userId: string, from: string, to: string): Promise<number> {
        return this.messages.templatesOfUserBetween(userId, from, to);
    }

    public async failed(id: string): Promise<boolean> {
        return this.messages.finish(id, MESSAGE_STATUSES.failed);
    }

    public async removeOlderThan(userId: string, cutoff: Date): Promise<number> {
        return this.messages.removeOlderThan(userId, cutoff);
    }

    public async removeOfUser(userId: string): Promise<number> {
        return this.messages.removeOfUser(userId);
    }

    public async listAll(offset: number, limit: number): Promise<NoticeMessageRow[]> {
        return this.messages.listAll(offset, limit);
    }
}

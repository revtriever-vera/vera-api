import { Injectable } from '@nestjs/common';
import { NoticeMessagesRepository } from '../repositories/notice-messages.repository';
import { MESSAGE_STATUSES, NewNoticeMessage, NoticeMessageKind, NoticeMessageRow } from './notices.types';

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

    public async delivered(id: string): Promise<boolean> {
        return this.messages.finish(id, MESSAGE_STATUSES.delivered);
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

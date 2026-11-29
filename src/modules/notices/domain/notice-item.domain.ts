import { Injectable } from '@nestjs/common';
import { NoticesRepository } from '../repositories/notices.repository';
import { ListOnlyReason, NOTICE_STATUSES, NoticeChannel, NoticeInsert, NoticeRow, SentPatch } from './notices.types';

@Injectable()
export class NoticeItemDomain {
    public constructor(private readonly notices: NoticesRepository) {}

    public async insertOnce(values: NoticeInsert): Promise<NoticeRow | null> {
        return this.notices.insertOnce(values);
    }

    public async pendingOfUser(userId: string): Promise<NoticeRow[]> {
        return this.notices.pendingOfUser(userId);
    }

    public async pendingOfCompany(offset: number, limit: number): Promise<NoticeRow[]> {
        return this.notices.pendingOfCompany(offset, limit);
    }

    public async expire(ids: readonly string[]): Promise<number> {
        return this.notices.settle(ids, { status: NOTICE_STATUSES.expired, reason: null });
    }

    public async keepInList(ids: readonly string[], reason: ListOnlyReason): Promise<number> {
        return this.notices.settle(ids, { status: NOTICE_STATUSES.listOnly, reason });
    }

    public async postpone(ids: readonly string[], deliverOn: string): Promise<number> {
        return this.notices.postpone(ids, deliverOn);
    }

    public async markSent(ids: readonly string[], patch: SentPatch): Promise<number> {
        return this.notices.markSent(ids, patch);
    }

    public async ofMessage(messageId: string): Promise<NoticeRow[]> {
        return this.notices.ofMessage(messageId);
    }

    public async rechannelMessage(messageId: string, channel: NoticeChannel): Promise<number> {
        return this.notices.rechannelMessage(messageId, channel);
    }

    public async byId(id: string): Promise<NoticeRow | null> {
        return this.notices.findById(id);
    }

    public async unsendMessage(messageId: string, reason: ListOnlyReason): Promise<number> {
        return this.notices.unsendMessage(messageId, reason);
    }

    public async feedOf(userId: string, since: Date): Promise<NoticeRow[]> {
        return this.notices.feedOf(userId, since);
    }

    public async countListOnlySince(userId: string, since: Date): Promise<number> {
        return (await this.notices.listOnlySince(userId, since)).length;
    }

    public async markSeen(userId: string, at: Date): Promise<number> {
        return this.notices.markSeen(userId, at);
    }

    public async removeOlderThan(userId: string, cutoff: Date): Promise<number> {
        return this.notices.removeOlderThan(userId, cutoff);
    }

    public async removeOfUser(userId: string): Promise<number> {
        return this.notices.removeOfUser(userId);
    }

    public async listAll(offset: number, limit: number): Promise<NoticeRow[]> {
        return this.notices.listAll(offset, limit);
    }
}

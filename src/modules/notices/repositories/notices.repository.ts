import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { NOTICE_STATUSES, NoticeChannel, NoticeInsert, NoticeRow, NoticeStatus, SentPatch } from '../domain/notices.types';

const BATCH: number = 500;
const PENDING_LIMIT: number = 500;
const FEED_LIMIT: number = 200;

@Injectable()
export class NoticesRepository extends TenantRepository<'Notices'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'Notices');
    }

    public async insertOnce(values: NoticeInsert): Promise<NoticeRow | null> {
        const row: NoticeRow | undefined = await this.insertBuilder()
            .values({ ...values, id: IdUtil.newId(), companyId: this.companyId, data: JSON.stringify(values.data) })
            .onConflict((conflict) => conflict.columns(['companyId', 'userId', 'type', 'key']).where('deletedAt', 'is', null).doNothing())
            .returningAll()
            .executeTakeFirst();
        return row ?? null;
    }

    public async pendingOfUser(userId: string): Promise<NoticeRow[]> {
        return this.findMany({ userId, status: NOTICE_STATUSES.pending }, { limit: PENDING_LIMIT });
    }

    public async pendingOfCompany(offset: number, limit: number): Promise<NoticeRow[]> {
        return this.findMany({ status: NOTICE_STATUSES.pending }, { limit, offset, orderBy: [{ property: 'id', direction: 'asc' }] });
    }

    public async settle(ids: readonly string[], patch: { status: NoticeStatus; reason: string | null }): Promise<number> {
        if (ids.length === 0) {
            return 0;
        }
        return (await this.updateManyRows({ id: ids, status: NOTICE_STATUSES.pending }, { ...patch, updatedAt: new Date() })).length;
    }

    public async postpone(ids: readonly string[], deliverOn: string): Promise<number> {
        if (ids.length === 0) {
            return 0;
        }
        return (await this.updateManyRows({ id: ids, status: NOTICE_STATUSES.pending }, { deliverOn, updatedAt: new Date() })).length;
    }

    public async markSent(ids: readonly string[], patch: SentPatch): Promise<number> {
        if (ids.length === 0) {
            return 0;
        }
        const rows: NoticeRow[] = await this.updateManyRows(
            { id: ids, status: NOTICE_STATUSES.pending },
            { ...patch, status: NOTICE_STATUSES.sent, reason: null, updatedAt: new Date() }
        );
        return rows.length;
    }

    public async ofMessage(messageId: string): Promise<NoticeRow[]> {
        return this.findMany({ messageId }, { limit: PENDING_LIMIT });
    }

    public async rechannelMessage(messageId: string, channel: NoticeChannel): Promise<number> {
        const rows: NoticeRow[] = await this.updateManyRows(
            { messageId, status: NOTICE_STATUSES.sent },
            { channel, updatedAt: new Date() }
        );
        return rows.length;
    }

    public async unsendMessage(messageId: string, reason: string): Promise<number> {
        const rows: NoticeRow[] = await this.updateManyRows(
            { messageId, status: NOTICE_STATUSES.sent },
            { status: NOTICE_STATUSES.listOnly, reason, sentOn: null, updatedAt: new Date() }
        );
        return rows.length;
    }

    public async feedOf(userId: string, since: Date): Promise<NoticeRow[]> {
        return this.findMany(
            { userId, createdAt: { '>=': since } },
            {
                limit: FEED_LIMIT,
                orderBy: [
                    { property: 'createdAt', direction: 'desc' },
                    { property: 'id', direction: 'desc' }
                ]
            }
        );
    }

    public async listOnlySince(userId: string, since: Date): Promise<NoticeRow[]> {
        return this.findMany({ userId, status: NOTICE_STATUSES.listOnly, createdAt: { '>=': since } }, { limit: FEED_LIMIT });
    }

    public async markSeen(userId: string, at: Date): Promise<number> {
        return (await this.updateManyRows({ userId, seenAt: null }, { seenAt: at, updatedAt: at })).length;
    }

    public async removeOlderThan(userId: string, cutoff: Date): Promise<number> {
        return this.hardDeleteBefore('createdAt', cutoff, BATCH, { companyId: this.companyId, userId });
    }

    public async removeOfUser(userId: string): Promise<number> {
        return this.hardDeleteWhere({ userId }, BATCH);
    }

    public async listAll(offset: number, limit: number): Promise<NoticeRow[]> {
        return this.findMany(
            {},
            {
                limit,
                offset,
                orderBy: [
                    { property: 'createdAt', direction: 'asc' },
                    { property: 'id', direction: 'asc' }
                ]
            }
        );
    }
}

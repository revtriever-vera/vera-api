import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { MESSAGE_STATUSES, NewNoticeMessage, NoticeMessageKind, NoticeMessageRow } from '../domain/notices.types';

const BATCH: number = 500;
const WINDOW_LIMIT: number = 100;

@Injectable()
export class NoticeMessagesRepository extends TenantRepository<'NoticeMessages'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'NoticeMessages');
    }

    public async prepare(message: NewNoticeMessage): Promise<NoticeMessageRow | null> {
        const row: NoticeMessageRow | undefined = await this.insertBuilder()
            .values({
                ...message,
                id: IdUtil.newId(),
                companyId: this.companyId,
                status: MESSAGE_STATUSES.prepared,
                noticeIds: JSON.stringify(message.noticeIds)
            })
            .onConflict((conflict) => conflict.columns(['companyId', 'userId', 'kind', 'localDate', 'slot']).doNothing())
            .returningAll()
            .executeTakeFirst();
        return row ?? null;
    }

    public async ofUserBetween(userId: string, kind: NoticeMessageKind, from: string, to: string): Promise<NoticeMessageRow[]> {
        return this.findMany(
            { userId, kind, localDate: { '>=': from, '<=': to } },
            { limit: WINDOW_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] }
        );
    }

    public async finish(id: string, status: typeof MESSAGE_STATUSES.delivered | typeof MESSAGE_STATUSES.failed): Promise<boolean> {
        const rows: NoticeMessageRow[] = await this.updateManyRows(
            { id, status: MESSAGE_STATUSES.prepared },
            { status, updatedAt: new Date() }
        );
        return rows.length > 0;
    }

    public async removeOlderThan(userId: string, cutoff: Date): Promise<number> {
        return this.hardDeleteBefore('createdAt', cutoff, BATCH, { companyId: this.companyId, userId });
    }

    public async removeOfUser(userId: string): Promise<number> {
        return this.hardDeleteWhere({ userId }, BATCH);
    }

    public async listAll(offset: number, limit: number): Promise<NoticeMessageRow[]> {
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

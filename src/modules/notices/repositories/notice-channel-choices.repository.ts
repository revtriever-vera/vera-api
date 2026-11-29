import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { NoticeChannel, NoticeChannelChoice } from '../domain/notices.types';

const BATCH: number = 500;

@Injectable()
export class NoticeChannelChoicesRepository extends TenantRepository<'NoticeChannelChoices'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'NoticeChannelChoices');
    }

    public async choose(userId: string, channel: NoticeChannel): Promise<NoticeChannelChoice> {
        return this.upsertRow(
            { id: IdUtil.newId(), companyId: this.companyId, userId, channel },
            { columns: ['companyId', 'userId'], update: { channel, updatedAt: new Date() } }
        );
    }

    public async ofUser(userId: string): Promise<NoticeChannelChoice | null> {
        return this.findOne({ userId });
    }

    public async listAll(offset: number, limit: number): Promise<NoticeChannelChoice[]> {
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

    public async removeOfUser(userId: string): Promise<number> {
        return this.hardDeleteWhere({ userId }, BATCH);
    }
}

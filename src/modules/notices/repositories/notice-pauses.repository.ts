import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { NoticePause } from '../domain/notices.types';

const ACTIVE_LIMIT: number = 1000;
const BATCH: number = 500;

@Injectable()
export class NoticePausesRepository extends TenantRepository<'NoticePauses'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'NoticePauses');
    }

    public async setUntil(userId: string, pausedUntil: Date | null, at: Date): Promise<NoticePause> {
        return this.upsertRow(
            { id: IdUtil.newId(), companyId: this.companyId, userId, pausedUntil },
            { columns: ['companyId', 'userId'], update: { pausedUntil, updatedAt: at } }
        );
    }

    public async activeOfUser(userId: string, at: Date): Promise<NoticePause | null> {
        return this.findOne({ userId, pausedUntil: { '>': at } });
    }

    public async active(at: Date): Promise<NoticePause[]> {
        return this.findMany({ pausedUntil: { '>': at } }, { limit: ACTIVE_LIMIT });
    }

    public async listAll(offset: number, limit: number): Promise<NoticePause[]> {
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

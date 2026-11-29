import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { InboxSender } from '../domain/spending-inbox.types';

@Injectable()
export class InboxSendersRepository extends TenantRepository<'InboxSenders'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InboxSenders');
    }

    public async findByEmail(email: string): Promise<InboxSender | null> {
        return this.findOne({ email });
    }

    public async createIfNew(email: string): Promise<InboxSender | null> {
        const row: InboxSender | undefined = await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, email })
            .onConflict((conflict) => conflict.columns(['companyId', 'email']).where('deletedAt', 'is', null).doNothing())
            .returningAll()
            .executeTakeFirst();
        return row ?? null;
    }

    public async softRemove(id: string): Promise<InboxSender | null> {
        return this.softDeleteRow(id);
    }

    public async listAll(offset: number, limit: number): Promise<InboxSender[]> {
        return this.findMany({}, { offset, limit, orderBy: [{ property: 'createdAt', direction: 'asc' }] });
    }
}

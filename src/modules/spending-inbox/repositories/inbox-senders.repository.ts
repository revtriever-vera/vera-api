import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { InboxSender } from '../domain/spending-inbox.types';

@Injectable()
export class InboxSendersRepository extends TenantRepository<'InboxSenders'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InboxSenders');
    }

    public async findByEmail(email: string): Promise<InboxSender | null> {
        return this.findOne({ email });
    }

    public async listAll(offset: number, limit: number): Promise<InboxSender[]> {
        return this.findMany({}, { offset, limit, orderBy: [{ property: 'createdAt', direction: 'asc' }] });
    }
}

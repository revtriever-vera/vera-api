import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareTenantRepository } from '../../../core/database/repositories/bare-tenant.repository';
import { InboxAttachmentSummary, NewInboxAttachment } from '../domain/spending-inbox.types';

type CreateAttachmentData = Omit<NewInboxAttachment, 'companyId' | 'createdAt'>;

@Injectable()
export class InboxAttachmentsRepository extends BareTenantRepository<'InboxAttachments'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InboxAttachments');
    }

    public async createMany(rows: readonly CreateAttachmentData[]): Promise<void> {
        if (rows.length === 0) {
            return;
        }
        await this.createManyRows(rows.map((row: CreateAttachmentData): NewInboxAttachment => ({ ...row, companyId: this.companyId })));
    }

    public async listSummariesOfItems(itemIds: readonly string[]): Promise<InboxAttachmentSummary[]> {
        if (itemIds.length === 0) {
            return [];
        }
        return this.selectScoped()
            .select(['id', 'companyId', 'itemId', 'position', 'fileName', 'contentType', 'kind', 'sizeBytes', 'sha256', 'createdAt'])
            .where('itemId', 'in', [...itemIds])
            .orderBy('position', 'asc')
            .execute();
    }
}

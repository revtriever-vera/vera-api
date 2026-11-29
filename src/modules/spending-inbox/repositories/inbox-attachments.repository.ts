import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareTenantRepository } from '../../../core/database/repositories/bare-tenant.repository';
import { InboxAttachment, InboxAttachmentSummary, NewInboxAttachment } from '../domain/spending-inbox.types';

type CreateAttachmentData = Omit<NewInboxAttachment, 'companyId' | 'createdAt' | 'updatedAt'>;

const SUMMARY_COLUMNS: readonly (keyof InboxAttachmentSummary)[] = [
    'id',
    'companyId',
    'itemId',
    'position',
    'fileName',
    'contentType',
    'kind',
    'sizeBytes',
    'sha256',
    'readStatus',
    'readReason',
    'modelPreviewId',
    'reading',
    'readAt',
    'createdAt',
    'updatedAt'
];

export type RecordReadData = Pick<NewInboxAttachment, 'readStatus' | 'readReason' | 'modelPreviewId' | 'reading' | 'readAt'>;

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
            .select(SUMMARY_COLUMNS)
            .where('itemId', 'in', [...itemIds])
            .orderBy('position', 'asc')
            .execute();
    }

    public async listOfItem(itemId: string, kinds: readonly string[]): Promise<InboxAttachment[]> {
        return this.findMany({ itemId, kind: [...kinds] }, { orderBy: [{ property: 'position', direction: 'asc' }] });
    }

    public async listAllOfItem(itemId: string): Promise<InboxAttachment[]> {
        return this.findMany({ itemId }, { orderBy: [{ property: 'position', direction: 'asc' }] });
    }

    public async removeOfItem(itemId: string, max: number): Promise<number> {
        return this.hardDeleteWhere({ itemId }, max);
    }

    public async recordRead(id: string, data: RecordReadData): Promise<void> {
        await this.updateManyRows({ id }, data);
    }
}

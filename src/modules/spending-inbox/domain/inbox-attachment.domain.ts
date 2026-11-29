import { Injectable } from '@nestjs/common';
import { InboxAttachmentsRepository } from '../repositories/inbox-attachments.repository';
import { AttachmentReadResult, InboxAttachment, InboxAttachmentSummary, MODEL_KINDS, SealedAttachment } from './spending-inbox.types';
import { IdUtil } from '../../../shared/utils/id.util';

const MAX_ATTACHMENTS_PER_DELETE: number = 10;

@Injectable()
export class InboxAttachmentDomain {
    public constructor(private readonly attachments: InboxAttachmentsRepository) {}

    public async attach(itemId: string, sealed: readonly SealedAttachment[]): Promise<void> {
        await this.attachments.createMany(
            sealed.map((attachment: SealedAttachment, position: number) => ({ id: IdUtil.newId(), itemId, position, ...attachment }))
        );
    }

    public async summariesOf(itemIds: readonly string[]): Promise<InboxAttachmentSummary[]> {
        return this.attachments.listSummariesOfItems(itemIds);
    }

    public async modelReadableOf(itemId: string): Promise<InboxAttachment[]> {
        return this.attachments.listOfItem(itemId, [...MODEL_KINDS]);
    }

    public async allOf(itemId: string): Promise<InboxAttachment[]> {
        return this.attachments.listAllOfItem(itemId);
    }

    public async removeOf(itemId: string): Promise<number> {
        return this.attachments.removeOfItem(itemId, MAX_ATTACHMENTS_PER_DELETE);
    }

    public async recordRead(id: string, result: AttachmentReadResult, now: Date): Promise<void> {
        if (result.status === 'ready') {
            await this.attachments.recordRead(id, {
                readStatus: result.status,
                readReason: null,
                modelPreviewId: result.previewId,
                reading: JSON.stringify(result.reading),
                readAt: now
            });
            return;
        }
        await this.attachments.recordRead(id, {
            readStatus: result.status,
            readReason: result.reason,
            modelPreviewId: null,
            reading: null,
            readAt: now
        });
    }
}

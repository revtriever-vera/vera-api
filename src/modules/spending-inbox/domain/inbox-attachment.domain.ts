import { Injectable } from '@nestjs/common';
import { InboxAttachmentsRepository } from '../repositories/inbox-attachments.repository';
import { InboxAttachmentSummary, SealedAttachment } from './spending-inbox.types';
import { IdUtil } from '../../../shared/utils/id.util';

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
}

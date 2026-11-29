import { Injectable } from '@nestjs/common';
import { InboxAddressView, InboxAttachmentSummary, ItemWithAttachments } from '../domain/spending-inbox.types';
import { AddressView, InboxItemView, inboxItemSchema, itemAttachmentSchema } from '../validation/spending-inbox.schemas';

@Injectable()
export class InboxViewMapper {
    public address(view: InboxAddressView): AddressView {
        return {
            address: view.address,
            enabled: view.enabled,
            createdAt: view.createdAt.toISOString(),
            rotatedAt: view.rotatedAt?.toISOString() ?? null
        };
    }

    public item(entry: ItemWithAttachments): InboxItemView {
        const { item } = entry;
        return {
            id: item.id,
            from: item.fromEmail,
            subject: item.subject,
            sentAt: item.sentAt?.toISOString() ?? null,
            receivedAt: item.createdAt.toISOString(),
            senderStatus: inboxItemSchema.shape.senderStatus.parse(item.senderStatus),
            status: inboxItemSchema.shape.status.parse(item.status),
            expiresAt: item.expiresAt.toISOString(),
            attachments: entry.attachments.map((attachment: InboxAttachmentSummary) => ({
                id: attachment.id,
                fileName: attachment.fileName,
                kind: itemAttachmentSchema.shape.kind.parse(attachment.kind),
                sizeBytes: attachment.sizeBytes
            })),
            attachmentsDiscarded: item.attachmentsDiscarded
        };
    }
}

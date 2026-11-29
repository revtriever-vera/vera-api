import { Injectable } from '@nestjs/common';
import { InboxAddressView, InboxAttachmentSummary, InboxSettingsRow, ItemWithAttachments } from '../domain/spending-inbox.types';
import {
    AddressView,
    attachmentReadingSchema,
    AttachmentReadingView,
    InboxItemView,
    inboxItemSchema,
    InboxSettingsView,
    itemAttachmentSchema,
    ItemAttachmentView,
    StoredAttachmentReading,
    storedAttachmentReadingSchema
} from '../validation/spending-inbox.schemas';

function readingOf(attachment: InboxAttachmentSummary): AttachmentReadingView | null {
    if (attachment.readStatus === null) {
        return null;
    }
    const status: AttachmentReadingView['status'] = attachmentReadingSchema.shape.status.parse(attachment.readStatus);
    const stored: StoredAttachmentReading | null =
        attachment.reading === null ? null : storedAttachmentReadingSchema.parse(attachment.reading);
    return {
        status,
        reason: attachmentReadingSchema.shape.reason.parse(attachment.readReason),
        preview: stored === null ? null : { origin: 'model', ...stored }
    };
}

function attachmentOf(attachment: InboxAttachmentSummary): ItemAttachmentView {
    return {
        id: attachment.id,
        fileName: attachment.fileName,
        kind: itemAttachmentSchema.shape.kind.parse(attachment.kind),
        sizeBytes: attachment.sizeBytes,
        reading: readingOf(attachment)
    };
}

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

    public settings(row: InboxSettingsRow | null): InboxSettingsView {
        return { readAttachmentsWithModel: row?.readAttachmentsWithModel === true, updatedAt: row?.updatedAt.toISOString() ?? null };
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
            statusReason: inboxItemSchema.shape.statusReason.parse(item.statusReason),
            expiresAt: item.expiresAt.toISOString(),
            attachments: entry.attachments.map(attachmentOf),
            attachmentsDiscarded: item.attachmentsDiscarded
        };
    }
}

import { Injectable } from '@nestjs/common';
import {
    AttachmentSuggestions,
    InboxAddressView,
    InboxAttachmentSummary,
    InboxSender,
    InboxSettingsRow,
    ItemWithAttachments,
    MODEL_KINDS
} from '../domain/spending-inbox.types';
import {
    AddressView,
    AttachmentPreviewView,
    attachmentReadingSchema,
    AttachmentReadingView,
    InboxItemView,
    inboxItemSchema,
    InboxSenderView,
    InboxSettingsView,
    itemAttachmentSchema,
    ItemAttachmentView,
    StoredAttachmentReading,
    storedAttachmentReadingSchema
} from '../validation/spending-inbox.schemas';
import { InboxAccountSuggestions } from './inbox-account-suggestions.service';

function previewOf(attachment: InboxAttachmentSummary, suggestions: AttachmentSuggestions): AttachmentPreviewView | null {
    if (attachment.reading === null) {
        return null;
    }
    const { numberLast4: _numberLast4, ...stored }: StoredAttachmentReading = storedAttachmentReadingSchema.parse(attachment.reading);
    return {
        origin: MODEL_KINDS.has(attachment.kind) ? 'model' : 'file',
        ...stored,
        suggestedAccountId: suggestions.get(attachment.id) ?? null
    };
}

function readingOf(attachment: InboxAttachmentSummary, suggestions: AttachmentSuggestions): AttachmentReadingView | null {
    if (attachment.readStatus === null) {
        return null;
    }
    return {
        status: attachmentReadingSchema.shape.status.parse(attachment.readStatus),
        reason: attachmentReadingSchema.shape.reason.parse(attachment.readReason),
        preview: previewOf(attachment, suggestions)
    };
}

function attachmentOf(attachment: InboxAttachmentSummary, suggestions: AttachmentSuggestions): ItemAttachmentView {
    return {
        id: attachment.id,
        fileName: attachment.fileName,
        kind: itemAttachmentSchema.shape.kind.parse(attachment.kind),
        sizeBytes: attachment.sizeBytes,
        reading: readingOf(attachment, suggestions)
    };
}

function itemOf(entry: ItemWithAttachments, suggestions: AttachmentSuggestions): InboxItemView {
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
        forwardingCode: item.forwardingCode,
        confirmedAt: item.confirmedAt?.toISOString() ?? null,
        expiresAt: item.expiresAt.toISOString(),
        attachments: entry.attachments.map((attachment: InboxAttachmentSummary): ItemAttachmentView =>
            attachmentOf(attachment, suggestions)
        ),
        attachmentsDiscarded: item.attachmentsDiscarded
    };
}

@Injectable()
export class InboxViewMapper {
    public constructor(private readonly suggestions: InboxAccountSuggestions) {}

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

    public sender(sender: InboxSender): InboxSenderView {
        return { id: sender.id, email: sender.email, acceptedAt: sender.createdAt.toISOString() };
    }

    public async items(entries: readonly ItemWithAttachments[]): Promise<InboxItemView[]> {
        const suggestions: AttachmentSuggestions = await this.suggestions.of(entries);
        return entries.map((entry: ItemWithAttachments): InboxItemView => itemOf(entry, suggestions));
    }

    public async item(entry: ItemWithAttachments): Promise<InboxItemView> {
        return itemOf(entry, await this.suggestions.of([entry]));
    }
}

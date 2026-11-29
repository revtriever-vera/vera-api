import { Injectable } from '@nestjs/common';
import { InboxItemsRepository } from '../repositories/inbox-items.repository';
import { InboxAttachmentDomain } from './inbox-attachment.domain';
import {
    AttachmentReadResult,
    DailyQuota,
    InboxAttachment,
    InboxAttachmentSummary,
    InboxItem,
    ItemStatus,
    ItemStatusChange,
    ITEM_STATUSES,
    ItemWithAttachments,
    NewItemInput,
    StoredItem,
    UNCONFIRMED_STATUSES
} from './spending-inbox.types';

function groupByItem(attachments: readonly InboxAttachmentSummary[]): Map<string, InboxAttachmentSummary[]> {
    const grouped: Map<string, InboxAttachmentSummary[]> = new Map();
    for (const attachment of attachments) {
        grouped.set(attachment.itemId, [...(grouped.get(attachment.itemId) ?? []), attachment]);
    }
    return grouped;
}

@Injectable()
export class InboxItemDomain {
    public constructor(
        private readonly items: InboxItemsRepository,
        private readonly attachments: InboxAttachmentDomain
    ) {}

    public async findByMessageId(messageId: string): Promise<InboxItem | null> {
        return this.items.findByMessageId(messageId);
    }

    public async createWithinQuota(input: NewItemInput, quota: DailyQuota): Promise<StoredItem | null> {
        await this.items.lockDailyQuota();
        const existing: InboxItem | null = await this.items.findByMessageId(input.message.messageId);
        if (existing !== null) {
            return { item: existing, duplicate: true };
        }
        if ((await this.items.countCreatedSince(quota.since)) >= quota.limit) {
            return null;
        }
        return this.create(input);
    }

    private async create(input: NewItemInput): Promise<StoredItem> {
        const created: InboxItem | null = await this.items.createIfNew({
            id: input.id,
            messageId: input.message.messageId,
            fromEmail: input.message.fromEmail,
            subject: input.message.subject,
            sentAt: input.message.sentAt,
            senderStatus: input.senderStatus,
            status: ITEM_STATUSES.received,
            sizeBytes: input.message.sizeBytes,
            attachmentsDiscarded: input.message.discarded,
            expiresAt: input.expiresAt
        });
        if (created === null) {
            return { item: await this.requireByMessageId(input.message.messageId), duplicate: true };
        }
        await this.attachments.attach(created.id, input.attachments);
        return { item: created, duplicate: false };
    }

    public async countCreatedSince(since: Date): Promise<number> {
        return this.items.countCreatedSince(since);
    }

    public async listOpen(now: Date, limit: number): Promise<ItemWithAttachments[]> {
        const items: InboxItem[] = await this.items.listOpen(now, limit);
        const grouped: Map<string, InboxAttachmentSummary[]> = groupByItem(
            await this.attachments.summariesOf(items.map((item: InboxItem): string => item.id))
        );
        return items.map((item: InboxItem): ItemWithAttachments => ({ item, attachments: grouped.get(item.id) ?? [] }));
    }

    public async findById(id: string): Promise<InboxItem | null> {
        return this.items.findById(id);
    }

    public async withAttachments(item: InboxItem): Promise<ItemWithAttachments> {
        return { item, attachments: await this.attachments.summariesOf([item.id]) };
    }

    public async modelReadableAttachmentsOf(itemId: string): Promise<InboxAttachment[]> {
        return this.attachments.modelReadableOf(itemId);
    }

    public async recordAttachmentRead(attachmentId: string, result: AttachmentReadResult, now: Date): Promise<void> {
        await this.attachments.recordRead(attachmentId, result, now);
    }

    public async changeStatus(id: string, change: ItemStatusChange, from: readonly ItemStatus[], now: Date): Promise<InboxItem | null> {
        return this.items.changeStatus(id, { status: change.status, statusReason: change.reason, updatedAt: now }, from);
    }

    public async removeExpiredUnconfirmed(id: string, now: Date): Promise<number> {
        return this.items.removeExpired(id, UNCONFIRMED_STATUSES, now);
    }

    private async requireByMessageId(messageId: string): Promise<InboxItem> {
        const found: InboxItem | null = await this.items.findByMessageId(messageId);
        if (found === null) {
            throw new Error('inbox item conflicted on Message-ID but could not be read');
        }
        return found;
    }
}

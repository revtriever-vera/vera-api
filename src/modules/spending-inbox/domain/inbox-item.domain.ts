import { Injectable } from '@nestjs/common';
import { InboxItemsRepository } from '../repositories/inbox-items.repository';
import { InboxAttachmentDomain } from './inbox-attachment.domain';
import { initialStatusOf } from './inbox-item-status';
import {
    ALL_ITEM_STATUSES,
    AttachmentReadResult,
    DailyQuota,
    InboxAttachment,
    InboxAttachmentSummary,
    InboxItem,
    ItemStatus,
    ItemStatusChange,
    ITEM_STATUSES,
    ItemWithAttachments,
    LISTED_STATUSES,
    NewItemInput,
    PENDING_STATUSES,
    SENDER_STATUSES,
    StoredItem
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
            status: initialStatusOf(input.senderStatus, input.message.forwardingCode),
            forwardingCode: input.message.forwardingCode,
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
        const items: InboxItem[] = await this.items.listOpen(now, limit, LISTED_STATUSES);
        const grouped: Map<string, InboxAttachmentSummary[]> = groupByItem(
            await this.attachments.summariesOf(items.map((item: InboxItem): string => item.id))
        );
        return items.map((item: InboxItem): ItemWithAttachments => ({ item, attachments: grouped.get(item.id) ?? [] }));
    }

    public async countPending(now: Date): Promise<number> {
        return this.items.countOpen(now, PENDING_STATUSES);
    }

    public async attachmentsOf(itemId: string): Promise<InboxAttachment[]> {
        return this.attachments.allOf(itemId);
    }

    public async releaseFrom(fromEmail: string, now: Date): Promise<InboxItem[]> {
        return this.items.releaseFrom(
            fromEmail,
            { status: ITEM_STATUSES.received, senderStatus: SENDER_STATUSES.known, updatedAt: now },
            ITEM_STATUSES.newSender,
            now
        );
    }

    public async markConfirmed(id: string, now: Date): Promise<InboxItem | null> {
        return this.items.markConfirmed(
            id,
            { status: ITEM_STATUSES.confirmed, statusReason: null, confirmedAt: now, updatedAt: now },
            ITEM_STATUSES.ready
        );
    }

    public async dropAttachments(itemId: string): Promise<number> {
        return this.attachments.removeOf(itemId);
    }

    public async discard(id: string): Promise<boolean> {
        return (await this.items.removeById(id)) > 0;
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

    public async removeExpired(id: string, now: Date): Promise<number> {
        return this.items.removeExpired(id, ALL_ITEM_STATUSES, now);
    }

    private async requireByMessageId(messageId: string): Promise<InboxItem> {
        const found: InboxItem | null = await this.items.findByMessageId(messageId);
        if (found === null) {
            throw new Error('inbox item conflicted on Message-ID but could not be read');
        }
        return found;
    }
}

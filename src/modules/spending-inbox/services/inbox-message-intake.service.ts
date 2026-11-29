import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxItem, ReceivedMessage, SealedAttachment, SenderStatus, StoredItem } from '../domain/spending-inbox.types';
import { ReceiveResult } from '../validation/spending-inbox.schemas';
import { InboxAttachmentSealer } from './inbox-attachment-sealer.service';
import { InboxExpiryScheduler } from './inbox-expiry-scheduler.service';
import { InboxItemRecorder } from './inbox-item-recorder.service';
import { InboxSenderClassifier } from './inbox-sender-classifier.service';
import { MimeMessageReader } from './mime-message-reader.service';
import { SpendingInboxLogService } from './spending-inbox-log.service';
import { SpendingInboxMetricsService } from './spending-inbox-metrics.service';

@Injectable()
export class InboxMessageIntake {
    public constructor(
        private readonly reader: MimeMessageReader,
        private readonly items: InboxItemDomain,
        private readonly classifier: InboxSenderClassifier,
        private readonly sealer: InboxAttachmentSealer,
        private readonly recorder: InboxItemRecorder,
        private readonly expiry: InboxExpiryScheduler,
        private readonly logs: SpendingInboxLogService,
        private readonly metrics: SpendingInboxMetricsService
    ) {}

    @AsCompany()
    public async store(_companyId: string, raw: Buffer, now: Date): Promise<ReceiveResult> {
        const message: ReceivedMessage = await this.readOrCount(raw);
        const existing: InboxItem | null = await this.items.findByMessageId(message.messageId);
        if (existing !== null) {
            return this.duplicateOf(existing);
        }
        const senderStatus: SenderStatus = await this.classifier.statusOf(message.fromEmail);
        const attachments: SealedAttachment[] = await this.sealer.sealAll(message.attachments);
        const stored: StoredItem = await this.recorder.record({ message, senderStatus, attachments }, now);
        if (stored.duplicate) {
            return this.duplicateOf(stored.item);
        }
        await this.expiry.schedule(stored.item, now);
        this.recordStored(stored.item, message, attachments.length);
        return { itemId: stored.item.id, duplicate: false };
    }

    private recordStored(item: InboxItem, message: ReceivedMessage, kept: number): void {
        this.logs.stored({
            itemId: item.id,
            senderStatus: item.senderStatus,
            attachments: kept,
            discarded: message.discarded,
            sizeBytes: message.sizeBytes
        });
        this.metrics.message('stored');
    }

    private async readOrCount(raw: Buffer): Promise<ReceivedMessage> {
        try {
            return await this.reader.read(raw);
        } catch (error: unknown) {
            this.metrics.message('invalid');
            throw error;
        }
    }

    private duplicateOf(item: InboxItem): ReceiveResult {
        this.logs.duplicate(item.id);
        this.metrics.message('duplicate');
        return { itemId: item.id, duplicate: true };
    }
}

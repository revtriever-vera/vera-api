import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxMessageRefusedError } from '../domain/spending-inbox.errors';
import { CHECK_REJECTIONS, InboxItem, ReceivedMessage, SealedAttachment, SenderStatus, StoredItem } from '../domain/spending-inbox.types';
import { ReceiveResult } from '../validation/spending-inbox.schemas';
import { InboxAttachmentSealer } from './inbox-attachment-sealer.service';
import { InboxItemJobs } from './inbox-item-jobs.service';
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
        private readonly jobs: InboxItemJobs,
        private readonly logs: SpendingInboxLogService,
        private readonly metrics: SpendingInboxMetricsService
    ) {}

    @AsCompany()
    public async store(_companyId: string, raw: Buffer, now: Date): Promise<ReceiveResult> {
        const message: ReceivedMessage = await this.readOrCount(raw);
        const existing: InboxItem | null = await this.items.findByMessageId(message.messageId);
        if (existing !== null) {
            return this.duplicateOf(existing, now);
        }
        const senderStatus: SenderStatus = await this.classifier.statusOf(message.fromEmail);
        const attachments: SealedAttachment[] = await this.sealer.sealAll(message.attachments);
        const id: string = IdUtil.newId();
        const expiresAt: Date = this.recorder.expiryOf(now);
        await this.jobs.scheduleExpiry(id, expiresAt, now);
        const stored: StoredItem | null = await this.recorder.record({ id, message, senderStatus, attachments, expiresAt }, now);
        if (stored === null) {
            return this.overQuota();
        }
        if (stored.duplicate) {
            return this.duplicateOf(stored.item, now);
        }
        this.recordStored(stored.item, message, attachments.length);
        await this.jobs.announceArrival(stored.item.id);
        return { itemId: stored.item.id, duplicate: false };
    }

    private overQuota(): never {
        this.logs.refused(CHECK_REJECTIONS.dailyLimit);
        this.metrics.message('refused');
        throw new InboxMessageRefusedError(CHECK_REJECTIONS.dailyLimit);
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

    private async duplicateOf(item: InboxItem, now: Date): Promise<ReceiveResult> {
        await this.jobs.scheduleExpiry(item.id, item.expiresAt, now);
        await this.jobs.announceArrival(item.id);
        this.logs.duplicate(item.id);
        this.metrics.message('duplicate');
        return { itemId: item.id, duplicate: true };
    }
}

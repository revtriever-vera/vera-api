import { Injectable } from '@nestjs/common';
import {
    StatementFileIntakeService,
    StatementFileReview,
    StatementReviewOutcome
} from '../../statement-import/services/statement-file-intake.service';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { isPasswordProtectedPdf } from '../domain/pdf-password';
import {
    ATTACHMENT_KINDS,
    AttachmentReading,
    AttachmentReadResult,
    FILE_KINDS,
    InboxAttachment,
    InboxItem,
    READ_STATUSES,
    UNREADABLE_REASONS
} from '../domain/spending-inbox.types';
import { InboxAttachmentSealer } from './inbox-attachment-sealer.service';
import { unreadableReasonOf } from './inbox-model-reader.service';

const PASSWORD_PROTECTED: AttachmentReadResult = { status: READ_STATUSES.unreadable, reason: UNREADABLE_REASONS.passwordProtected };

function readingOf(review: StatementFileReview): AttachmentReading {
    return {
        transactions: review.transactions,
        periodStart: review.periodStart,
        periodEnd: review.periodEnd,
        currency: review.currency,
        inflowMinor: review.inflowMinor,
        outflowMinor: review.outflowMinor,
        pagesNotRead: 0,
        institution: review.institution,
        numberLast4: review.numberLast4,
        accountKind: review.accountKind,
        suggestedAccountId: review.suggestedAccountId,
        alreadyImportedAt: review.alreadyImportedAt,
        uncategorized: review.uncategorized
    };
}

function resultOf(outcome: StatementReviewOutcome): AttachmentReadResult {
    if (outcome.kind === 'unreadable') {
        return { status: READ_STATUSES.unreadable, reason: unreadableReasonOf(outcome.reason, outcome.detail) };
    }
    return { status: READ_STATUSES.ready, previewId: null, reading: readingOf(outcome.review) };
}

function unread(attachment: InboxAttachment): boolean {
    return attachment.readStatus === null && (FILE_KINDS.has(attachment.kind) || attachment.kind === ATTACHMENT_KINDS.pdf);
}

@Injectable()
export class InboxFileReader {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly sealer: InboxAttachmentSealer,
        private readonly statements: StatementFileIntakeService
    ) {}

    public async read(item: InboxItem, now: Date): Promise<number> {
        const pending: InboxAttachment[] = (await this.items.attachmentsOf(item.id)).filter(unread);
        let recorded: number = 0;
        for (const attachment of pending) {
            const result: AttachmentReadResult | null = await this.readOne(attachment);
            if (result !== null) {
                await this.items.recordAttachmentRead(attachment.id, result, now);
                recorded += 1;
            }
        }
        return recorded;
    }

    public async hasPending(itemId: string): Promise<boolean> {
        return (await this.items.attachmentsOf(itemId)).some(unread);
    }

    private async readOne(attachment: InboxAttachment): Promise<AttachmentReadResult | null> {
        const buffer: Buffer = await this.sealer.open(attachment);
        if (attachment.kind === ATTACHMENT_KINDS.pdf) {
            return (await isPasswordProtectedPdf(buffer)) ? PASSWORD_PROTECTED : null;
        }
        return resultOf(await this.statements.readFile({ buffer, originalname: attachment.fileName, size: buffer.length }));
    }
}

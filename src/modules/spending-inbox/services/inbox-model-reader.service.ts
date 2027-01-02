import { Injectable } from '@nestjs/common';
import {
    StatementFileIntakeService,
    StatementModelOutcome,
    StatementReading
} from '../../statement-import/services/statement-file-intake.service';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import {
    AttachmentReading,
    AttachmentReadResult,
    InboxAttachment,
    InboxItem,
    ITEM_STATUSES,
    ItemStatusChange,
    READ_STATUSES,
    UNREADABLE_REASONS,
    UnreadableReason
} from '../domain/spending-inbox.types';
import { InboxAttachmentSealer } from './inbox-attachment-sealer.service';

const UNREADABLE_BY_CODE: ReadonlyMap<string, UnreadableReason> = new Map<string, UnreadableReason>([
    ['imports.model_unreadable', UNREADABLE_REASONS.unreadable],
    ['file.unreadable', UNREADABLE_REASONS.unreadable],
    ['file.too_many_pages', UNREADABLE_REASONS.tooManyPages],
    ['imports.unsupported_format', UNREADABLE_REASONS.unsupported],
    ['imports.mapping_required', UNREADABLE_REASONS.unsupported],
    ['imports.too_many_rows', UNREADABLE_REASONS.unsupported],
    ['imports.file_too_large', UNREADABLE_REASONS.unsupported]
]);

const EMPTY_DETAILS: ReadonlySet<string> = new Set<string>(['no_valid_rows']);

const MODEL_UNAVAILABLE: ItemStatusChange = { status: ITEM_STATUSES.unreadable, reason: UNREADABLE_REASONS.modelUnavailable };

function readingOf(reading: StatementReading): AttachmentReading {
    return {
        transactions: reading.transactions,
        periodStart: reading.periodStart,
        periodEnd: reading.periodEnd,
        currency: reading.currency,
        inflowMinor: reading.inflowMinor,
        outflowMinor: reading.outflowMinor,
        pagesNotRead: reading.pagesNotRead,
        institution: reading.institution,
        numberLast4: reading.numberLast4,
        accountKind: null,
        suggestedAccountId: reading.suggestedAccountId,
        alreadyImportedAt: reading.alreadyImportedAt,
        uncategorized: reading.uncategorized
    };
}

const NO_TRANSACTIONS_DETAIL: string = 'no_transactions';

export function unreadableReasonOf(code: string, detail: string | null): UnreadableReason {
    if (detail === NO_TRANSACTIONS_DETAIL) {
        return UNREADABLE_REASONS.noTransactions;
    }
    if (detail !== null && EMPTY_DETAILS.has(detail)) {
        return UNREADABLE_REASONS.empty;
    }
    return UNREADABLE_BY_CODE.get(code) ?? UNREADABLE_REASONS.invalidFile;
}

function pendingForModel(attachment: InboxAttachment): boolean {
    return attachment.readStatus !== READ_STATUSES.ready && attachment.readReason !== UNREADABLE_REASONS.passwordProtected;
}

@Injectable()
export class InboxModelReader {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly sealer: InboxAttachmentSealer,
        private readonly statements: StatementFileIntakeService
    ) {}

    public async hasPending(itemId: string): Promise<boolean> {
        return (await this.items.modelReadableAttachmentsOf(itemId)).some(pendingForModel);
    }

    public async read(item: InboxItem, now: Date): Promise<ItemStatusChange | null> {
        const pending: InboxAttachment[] = (await this.items.modelReadableAttachmentsOf(item.id)).filter(pendingForModel);
        for (const attachment of pending) {
            const result: AttachmentReadResult | null = await this.readOne(item, attachment);
            if (result === null) {
                return MODEL_UNAVAILABLE;
            }
            await this.items.recordAttachmentRead(attachment.id, result, now);
        }
        return null;
    }

    private async readOne(item: InboxItem, attachment: InboxAttachment): Promise<AttachmentReadResult | null> {
        const buffer: Buffer = await this.sealer.open(attachment);
        const outcome: StatementModelOutcome = await this.statements.readWithModel(
            { buffer, originalname: attachment.fileName, size: buffer.length },
            item.expiresAt
        );
        if (outcome.kind === 'unavailable') {
            return null;
        }
        if (outcome.kind === 'unreadable') {
            return { status: READ_STATUSES.unreadable, reason: unreadableReasonOf(outcome.reason, outcome.detail) };
        }
        return { status: READ_STATUSES.ready, previewId: outcome.reading.previewId, reading: readingOf(outcome.reading) };
    }
}

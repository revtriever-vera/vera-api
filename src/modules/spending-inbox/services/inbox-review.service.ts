import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import {
    IMPORT_CHANNELS,
    StatementFileIntakeService,
    StatementImported,
    StatementTarget
} from '../../statement-import/services/statement-file-intake.service';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxSenderDomain } from '../domain/inbox-sender.domain';
import { InboxItemAlreadyConfirmedError } from '../domain/spending-inbox.errors';
import {
    AcceptedSender,
    ConfirmedImport,
    ConfirmedItem,
    ConfirmTarget,
    InboxAttachment,
    InboxItem,
    InboxSender,
    READ_STATUSES
} from '../domain/spending-inbox.types';
import { InboxAttachmentSealer } from './inbox-attachment-sealer.service';
import { InboxItemJobs } from './inbox-item-jobs.service';

function importOf(imported: StatementImported): ConfirmedImport {
    return {
        importId: imported.importId,
        accountId: imported.accountId,
        accountName: imported.accountName,
        inserted: imported.inserted,
        duplicates: imported.duplicates,
        uncategorized: imported.uncategorized,
        periodStart: imported.periodStart,
        periodEnd: imported.periodEnd
    };
}

@Injectable()
export class InboxReview {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly senders: InboxSenderDomain,
        private readonly sealer: InboxAttachmentSealer,
        private readonly statements: StatementFileIntakeService,
        private readonly jobs: InboxItemJobs
    ) {}

    @UsingTransaction()
    public async confirm(item: InboxItem, target: ConfirmTarget, now: Date): Promise<ConfirmedItem> {
        const confirmed: InboxItem | null = await this.items.markConfirmed(item.id, now);
        if (confirmed === null) {
            throw new InboxItemAlreadyConfirmedError();
        }
        const ready: InboxAttachment[] = (await this.items.attachmentsOf(item.id)).filter(
            (attachment: InboxAttachment): boolean => attachment.readStatus === READ_STATUSES.ready
        );
        const imports: ConfirmedImport[] = [];
        let current: StatementTarget = target;
        for (const attachment of ready) {
            const imported: StatementImported = await this.commit(attachment, current);
            imports.push(importOf(imported));
            current = { accountId: imported.accountId, accountName: null };
        }
        await this.items.dropAttachments(item.id);
        return { item: confirmed, imports };
    }

    public async acceptSender(item: InboxItem, now: Date): Promise<AcceptedSender> {
        const accepted: AcceptedSender = await this.recordAcceptance(item, now);
        for (const released of accepted.released) {
            await this.jobs.announceAcceptance(released.id, now);
        }
        return accepted;
    }

    @UsingTransaction()
    private async recordAcceptance(item: InboxItem, now: Date): Promise<AcceptedSender> {
        const sender: InboxSender = await this.senders.accept(item.fromEmail);
        return { sender, released: await this.items.releaseFrom(item.fromEmail, now) };
    }

    private async commit(attachment: InboxAttachment, target: StatementTarget): Promise<StatementImported> {
        if (attachment.modelPreviewId !== null) {
            return this.statements.commitReading(attachment.modelPreviewId, target, IMPORT_CHANNELS.email);
        }
        const buffer: Buffer = await this.sealer.open(attachment);
        return this.statements.commitFile(
            { buffer, originalname: attachment.fileName, size: buffer.length },
            target,
            IMPORT_CHANNELS.email
        );
    }
}

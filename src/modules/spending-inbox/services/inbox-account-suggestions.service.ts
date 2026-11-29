import { Injectable } from '@nestjs/common';
import { AccountHint, StatementFileIntakeService } from '../../statement-import/services/statement-file-intake.service';
import { AttachmentSuggestions, InboxAttachmentSummary, ItemWithAttachments } from '../domain/spending-inbox.types';
import { StoredAttachmentReading, storedAttachmentReadingSchema } from '../validation/spending-inbox.schemas';

interface HintedAttachment {
    readonly attachmentId: string;
    readonly hint: AccountHint;
}

function hintedOf(attachment: InboxAttachmentSummary): HintedAttachment[] {
    if (attachment.reading === null) {
        return [];
    }
    const stored: StoredAttachmentReading = storedAttachmentReadingSchema.parse(attachment.reading);
    return [{ attachmentId: attachment.id, hint: { institution: stored.institution, numberLast4: stored.numberLast4 } }];
}

@Injectable()
export class InboxAccountSuggestions {
    public constructor(private readonly statements: StatementFileIntakeService) {}

    public async of(entries: readonly ItemWithAttachments[]): Promise<AttachmentSuggestions> {
        const hinted: HintedAttachment[] = entries.flatMap((entry: ItemWithAttachments) => entry.attachments.flatMap(hintedOf));
        const suggested: (string | null)[] = await this.statements.suggestAccounts(
            hinted.map((entry: HintedAttachment): AccountHint => entry.hint)
        );
        return new Map(
            hinted.map((entry: HintedAttachment, index: number): [string, string | null] => [entry.attachmentId, suggested[index] ?? null])
        );
    }
}

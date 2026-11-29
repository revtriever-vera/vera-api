import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import PostalMime from 'postal-mime';
import { spendingInboxConfig } from '../config/spending-inbox.config';
import { attachmentKindOf, safeFileName } from '../domain/attachment-kind';
import { forwardingCodeOf } from '../domain/forwarding-confirmation';
import { normalizeEmail } from '../domain/inbox-code';
import { InboxInvalidMessageError } from '../domain/spending-inbox.errors';
import { AttachmentKind, ReceivedAttachment, ReceivedMessage } from '../domain/spending-inbox.types';

const MAX_HEADER_TEXT: number = 500;

interface Selection {
    readonly kept: ReceivedAttachment[];
    readonly discarded: number;
}

function bytesOf(content: ArrayBuffer | Uint8Array | string): Buffer {
    if (typeof content === 'string') {
        return Buffer.from(content, 'utf8');
    }
    return content instanceof Uint8Array ? Buffer.from(content) : Buffer.from(new Uint8Array(content));
}

function headerText(value: string | undefined): string | null {
    const trimmed: string = (value ?? '').trim().slice(0, MAX_HEADER_TEXT);
    return trimmed.length > 0 ? trimmed : null;
}

function messageIdOf(value: string | undefined, raw: Buffer): string {
    const cleaned: string | null = headerText(value?.replace(/^<|>$/g, ''));
    return cleaned ?? `sha256:${createHash('sha256').update(raw).digest('hex')}`;
}

function dateOf(value: string | undefined): Date | null {
    const parsed: Date = new Date(value ?? '');
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function fromOf(email: PostalMime.Email): string {
    const address: string | undefined = email.from?.address;
    if (address === undefined || address.trim().length === 0) {
        throw new InboxInvalidMessageError('missing_from');
    }
    return normalizeEmail(address);
}

@Injectable()
export class MimeMessageReader {
    public constructor(@Inject(spendingInboxConfig.KEY) private readonly config: ConfigType<typeof spendingInboxConfig>) {}

    public async read(raw: Buffer): Promise<ReceivedMessage> {
        const email: PostalMime.Email = await this.parse(raw);
        const selection: Selection = this.select(email.attachments);
        const fromEmail: string = fromOf(email);
        const subject: string | null = headerText(email.subject);
        return {
            messageId: messageIdOf(email.messageId, raw),
            fromEmail,
            subject,
            sentAt: dateOf(email.date),
            sizeBytes: raw.length,
            attachments: selection.kept,
            discarded: selection.discarded,
            forwardingCode: forwardingCodeOf(fromEmail, subject, email.text ?? null)
        };
    }

    private async parse(raw: Buffer): Promise<PostalMime.Email> {
        try {
            return await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' });
        } catch (error: unknown) {
            throw new InboxInvalidMessageError('unreadable', error);
        }
    }

    private select(attachments: readonly PostalMime.Attachment[]): Selection {
        const parts: PostalMime.Attachment[] = attachments.filter((part: PostalMime.Attachment): boolean => part.related !== true);
        const kept: ReceivedAttachment[] = parts
            .map((part: PostalMime.Attachment, position: number): ReceivedAttachment | null => this.candidateOf(part, position))
            .filter((candidate: ReceivedAttachment | null): candidate is ReceivedAttachment => candidate !== null)
            .slice(0, this.config.INBOX_MAX_ATTACHMENTS);
        return { kept, discarded: parts.length - kept.length };
    }

    private candidateOf(attachment: PostalMime.Attachment, position: number): ReceivedAttachment | null {
        const bytes: Buffer = bytesOf(attachment.content);
        if (bytes.length === 0 || bytes.length > this.config.INBOX_MAX_ATTACHMENT_BYTES) {
            return null;
        }
        const kind: AttachmentKind | null = attachmentKindOf(attachment.filename ?? '', attachment.mimeType, bytes);
        if (kind === null) {
            return null;
        }
        return { fileName: safeFileName(attachment.filename, position, kind), contentType: attachment.mimeType.toLowerCase(), kind, bytes };
    }
}

import { Insertable, Selectable } from 'kysely';
import { InboxAddresses, InboxAttachments, InboxItems, InboxSenders } from '../../../core/database/generated/database.types';

export type InboxAddress = Selectable<InboxAddresses>;
export type NewInboxAddress = Insertable<InboxAddresses>;
export type InboxSender = Selectable<InboxSenders>;
export type NewInboxSender = Insertable<InboxSenders>;
export type InboxItem = Selectable<InboxItems>;
export type NewInboxItem = Insertable<InboxItems>;
export type InboxAttachment = Selectable<InboxAttachments>;
export type NewInboxAttachment = Insertable<InboxAttachments>;
export type InboxAttachmentSummary = Omit<InboxAttachment, 'sealed'>;

export const INBOX_LOCAL_PART: string = 'extrato';

export const CHECK_REJECTIONS = {
    unknownAddress: 'unknown_address',
    disabled: 'disabled',
    tooLarge: 'too_large',
    dailyLimit: 'daily_limit'
} as const;

export type CheckRejection = (typeof CHECK_REJECTIONS)[keyof typeof CHECK_REJECTIONS];

export type CheckVerdict =
    { readonly decision: 'accept'; readonly companyId: string } | { readonly decision: 'reject'; readonly reason: CheckRejection };

export const SENDER_STATUSES = { known: 'known', new: 'new' } as const;

export type SenderStatus = (typeof SENDER_STATUSES)[keyof typeof SENDER_STATUSES];

export const ITEM_STATUSES = { received: 'received' } as const;

export type ItemStatus = (typeof ITEM_STATUSES)[keyof typeof ITEM_STATUSES];

export const UNCONFIRMED_STATUSES: readonly ItemStatus[] = [ITEM_STATUSES.received];

export const ATTACHMENT_KINDS = { ofx: 'ofx', csv: 'csv', pdf: 'pdf', image: 'image' } as const;

export type AttachmentKind = (typeof ATTACHMENT_KINDS)[keyof typeof ATTACHMENT_KINDS];

export const ATTACHMENT_SEAL_PURPOSE: string = 'spending-inbox-attachment';

export const EXPIRY_MARGIN_MS: number = 60_000;

export const ITEMS_LIST_LIMIT: number = 200;

export interface InboxAddressView {
    readonly address: string;
    readonly enabled: boolean;
    readonly createdAt: Date;
    readonly rotatedAt: Date | null;
}

export interface ReceivedAttachment {
    readonly fileName: string;
    readonly contentType: string;
    readonly kind: AttachmentKind;
    readonly bytes: Buffer;
}

export interface ReceivedMessage {
    readonly messageId: string;
    readonly fromEmail: string;
    readonly subject: string | null;
    readonly sentAt: Date | null;
    readonly sizeBytes: number;
    readonly attachments: readonly ReceivedAttachment[];
    readonly discarded: number;
}

export interface SealedAttachment {
    readonly fileName: string;
    readonly contentType: string;
    readonly kind: AttachmentKind;
    readonly sizeBytes: number;
    readonly sha256: string;
    readonly sealed: string;
}

export interface NewItemInput {
    readonly id: string;
    readonly message: ReceivedMessage;
    readonly senderStatus: SenderStatus;
    readonly attachments: readonly SealedAttachment[];
    readonly expiresAt: Date;
}

export interface DailyQuota {
    readonly since: Date;
    readonly limit: number;
}

export interface StoredItem {
    readonly item: InboxItem;
    readonly duplicate: boolean;
}

export interface ItemWithAttachments {
    readonly item: InboxItem;
    readonly attachments: readonly InboxAttachmentSummary[];
}

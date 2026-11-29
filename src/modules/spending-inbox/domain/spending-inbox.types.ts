import { Insertable, Selectable } from 'kysely';
import { InboxAddresses, InboxAttachments, InboxItems, InboxSenders, InboxSettings } from '../../../core/database/generated/database.types';

export type InboxAddress = Selectable<InboxAddresses>;
export type NewInboxAddress = Insertable<InboxAddresses>;
export type InboxSender = Selectable<InboxSenders>;
export type NewInboxSender = Insertable<InboxSenders>;
export type InboxItem = Selectable<InboxItems>;
export type NewInboxItem = Insertable<InboxItems>;
export type InboxAttachment = Selectable<InboxAttachments>;
export type NewInboxAttachment = Insertable<InboxAttachments>;
export type InboxAttachmentSummary = Omit<InboxAttachment, 'sealed'>;

export type InboxSettingsRow = Selectable<InboxSettings>;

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

export const ITEM_STATUSES = {
    received: 'received',
    ready: 'ready',
    needsPermission: 'needs_permission',
    capReached: 'cap_reached',
    unreadable: 'unreadable',
    newSender: 'new_sender',
    forwardingConfirmation: 'forwarding_confirmation',
    confirmed: 'confirmed'
} as const;

export type ItemStatus = (typeof ITEM_STATUSES)[keyof typeof ITEM_STATUSES];

export const ALL_ITEM_STATUSES: readonly ItemStatus[] = Object.values(ITEM_STATUSES);

export const READABLE_STATUSES: readonly ItemStatus[] = [
    ITEM_STATUSES.received,
    ITEM_STATUSES.ready,
    ITEM_STATUSES.needsPermission,
    ITEM_STATUSES.capReached,
    ITEM_STATUSES.unreadable
];

export const PENDING_STATUSES: readonly ItemStatus[] = [ITEM_STATUSES.ready, ITEM_STATUSES.newSender, ITEM_STATUSES.forwardingConfirmation];

export const LISTED_STATUSES: readonly ItemStatus[] = ALL_ITEM_STATUSES.filter(
    (status: ItemStatus): boolean => status !== ITEM_STATUSES.confirmed
);

export const PERMISSION_REASONS = {
    attachmentsPermissionOff: 'attachments_permission_off',
    aiConsentMissing: 'ai_consent_missing'
} as const;

export type PermissionReason = (typeof PERMISSION_REASONS)[keyof typeof PERMISSION_REASONS];

export const LIMIT_REASONS = { monthlyCap: 'monthly_cap', hourlyLimit: 'hourly_limit' } as const;

export type LimitReason = (typeof LIMIT_REASONS)[keyof typeof LIMIT_REASONS];

export const UNREADABLE_REASONS = {
    noTransactions: 'no_transactions',
    unreadable: 'unreadable',
    tooManyPages: 'too_many_pages',
    invalidFile: 'invalid_file',
    modelUnavailable: 'model_unavailable',
    passwordProtected: 'password_protected',
    unsupported: 'unsupported',
    empty: 'empty'
} as const;

export type UnreadableReason = (typeof UNREADABLE_REASONS)[keyof typeof UNREADABLE_REASONS];

export type ItemStatusReason = PermissionReason | LimitReason | UnreadableReason;

export const READ_STATUSES = { ready: 'ready', unreadable: 'unreadable' } as const;

export type ReadStatus = (typeof READ_STATUSES)[keyof typeof READ_STATUSES];

export const READ_TRIGGERS = { arrival: 'arrival', person: 'person' } as const;

export type ReadTrigger = (typeof READ_TRIGGERS)[keyof typeof READ_TRIGGERS];

export const ATTACHMENT_KINDS = { ofx: 'ofx', csv: 'csv', pdf: 'pdf', image: 'image' } as const;

export type AttachmentKind = (typeof ATTACHMENT_KINDS)[keyof typeof ATTACHMENT_KINDS];

export const MODEL_KINDS: ReadonlySet<string> = new Set<string>([ATTACHMENT_KINDS.pdf, ATTACHMENT_KINDS.image]);

export const FILE_KINDS: ReadonlySet<string> = new Set<string>([ATTACHMENT_KINDS.ofx, ATTACHMENT_KINDS.csv]);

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
    readonly forwardingCode: string | null;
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

export interface AttachmentReading {
    readonly transactions: number;
    readonly periodStart: string | null;
    readonly periodEnd: string | null;
    readonly currency: string;
    readonly inflowMinor: number;
    readonly outflowMinor: number;
    readonly pagesNotRead: number;
    readonly institution: string | null;
    readonly numberLast4: string | null;
    readonly suggestedAccountId: string | null;
    readonly alreadyImportedAt: string | null;
    readonly uncategorized: number | null;
}

export type AttachmentReadResult =
    | { readonly status: 'ready'; readonly previewId: string | null; readonly reading: AttachmentReading }
    | { readonly status: 'unreadable'; readonly reason: UnreadableReason };

export interface SettingsChange {
    readonly readAttachmentsWithModel: boolean;
    readonly updatedByUserId: string | null;
    readonly now: Date;
}

export interface ItemStatusChange {
    readonly status: ItemStatus;
    readonly reason: ItemStatusReason | null;
}

export type AttachmentSuggestions = ReadonlyMap<string, string | null>;

export interface ItemWithAttachments {
    readonly item: InboxItem;
    readonly attachments: readonly InboxAttachmentSummary[];
}

export interface ConfirmTarget {
    readonly accountId: string | null;
    readonly accountName: string | null;
}

export interface ConfirmedImport {
    readonly importId: string;
    readonly accountId: string;
    readonly accountName: string;
    readonly inserted: number;
    readonly duplicates: number;
    readonly uncategorized: number;
    readonly periodStart: string | null;
    readonly periodEnd: string | null;
}

export interface ConfirmedItem {
    readonly item: InboxItem;
    readonly imports: readonly ConfirmedImport[];
}

export interface AcceptedSender {
    readonly sender: InboxSender;
    readonly released: readonly InboxItem[];
}

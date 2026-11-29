import {
    InboxAttachmentSummary,
    ITEM_STATUSES,
    ItemStatus,
    ItemStatusChange,
    READ_STATUSES,
    SENDER_STATUSES,
    SenderStatus,
    UNREADABLE_REASONS,
    UnreadableReason
} from './spending-inbox.types';

const EMPTY: ItemStatusChange = { status: ITEM_STATUSES.unreadable, reason: UNREADABLE_REASONS.empty };
const UNSUPPORTED: ItemStatusChange = { status: ITEM_STATUSES.unreadable, reason: UNREADABLE_REASONS.unsupported };

function knownReasonOf(reason: string | null): UnreadableReason {
    const known: UnreadableReason | undefined = Object.values(UNREADABLE_REASONS).find(
        (value: UnreadableReason): boolean => value === reason
    );
    return known ?? UNREADABLE_REASONS.unreadable;
}

export function initialStatusOf(senderStatus: SenderStatus, forwardingCode: string | null): ItemStatus {
    if (forwardingCode !== null) {
        return ITEM_STATUSES.forwardingConfirmation;
    }
    return senderStatus === SENDER_STATUSES.known ? ITEM_STATUSES.received : ITEM_STATUSES.newSender;
}

export function itemStatusOf(
    attachments: readonly InboxAttachmentSummary[],
    blocked: ItemStatusChange | null,
    discarded: number
): ItemStatusChange {
    if (attachments.length === 0) {
        return discarded > 0 ? UNSUPPORTED : EMPTY;
    }
    if (attachments.some((attachment: InboxAttachmentSummary): boolean => attachment.readStatus === READ_STATUSES.ready)) {
        return { status: ITEM_STATUSES.ready, reason: null };
    }
    if (blocked !== null) {
        return blocked;
    }
    const reason: string | null =
        attachments.find((attachment: InboxAttachmentSummary): boolean => attachment.readReason !== null)?.readReason ?? null;
    return { status: ITEM_STATUSES.unreadable, reason: knownReasonOf(reason) };
}

import { AppError } from '../../../shared/errors/app.error';
import { CheckRejection } from './spending-inbox.types';

export class InboxReceivingUnavailableError extends AppError {
    public constructor() {
        super({
            code: 'inbox.receiving_unavailable',
            status: 503,
            detail: 'Receiving statements by e-mail is not configured in this environment (signing secret or e-mail domain missing).'
        });
    }
}

export class InboxSignatureInvalidError extends AppError {
    public constructor(reason: 'bad_signature' | 'stale') {
        super({
            code: 'inbox.invalid_signature',
            status: 401,
            detail: 'The request signature is missing, wrong or older than five minutes.',
            meta: { reason }
        });
    }
}

export class InboxMessageRefusedError extends AppError {
    public constructor(reason: CheckRejection) {
        super({
            code: 'inbox.message_refused',
            status: 422,
            detail: 'The message was refused for this recipient.',
            meta: { reason }
        });
    }
}

export class InboxInvalidMessageError extends AppError {
    public constructor(reason: 'unreadable' | 'missing_from' | 'missing_recipient', cause?: unknown) {
        super({
            cause,
            code: 'inbox.invalid_message',
            status: 422,
            detail: 'The body is not a readable RFC 822 message with a From header, or the recipient header is missing.',
            meta: { reason }
        });
    }
}

export class InboxMessageTooLargeError extends AppError {
    public constructor(maxBytes: number) {
        super({
            code: 'inbox.message_too_large',
            status: 413,
            detail: 'The message is larger than the configured ceiling.',
            meta: { maxBytes }
        });
    }
}

export class InboxReceivingFailedError extends AppError {
    public constructor(cause: unknown) {
        super({
            cause,
            code: 'inbox.receiving_failed',
            status: 503,
            detail: 'The message could not be stored right now; nothing was written. Retry later.'
        });
    }
}

export class InboxItemNotFoundError extends AppError {
    public constructor() {
        super({ code: 'inbox.item_not_found', status: 404, detail: 'No open item with this id in the account.' });
    }
}

export class InboxSenderNotAcceptedError extends AppError {
    public constructor() {
        super({
            code: 'inbox.sender_not_accepted',
            status: 409,
            detail: 'The item came from a new sender: nothing of it is read until the sender is accepted.'
        });
    }
}

export class InboxNothingToReadError extends AppError {
    public constructor() {
        super({
            code: 'inbox.nothing_to_read',
            status: 422,
            detail: 'The item has no PDF or image attachment for the language model to read.'
        });
    }
}

export class InboxItemAlreadyConfirmedError extends AppError {
    public constructor() {
        super({
            code: 'inbox.item_already_confirmed',
            status: 409,
            detail: 'The item was already saved as transactions; nothing was written again.'
        });
    }
}

export class InboxItemNotReadyError extends AppError {
    public constructor(status: string) {
        super({
            code: 'inbox.item_not_ready',
            status: 409,
            detail: 'Only an item that is ready to check can be saved as transactions.',
            meta: { status }
        });
    }
}

export class InboxSenderNotAcceptableError extends AppError {
    public constructor() {
        super({
            code: 'inbox.sender_not_acceptable',
            status: 409,
            detail: 'Only the sender of an item waiting as a new sender can be accepted.'
        });
    }
}

export class InboxSenderNotFoundError extends AppError {
    public constructor() {
        super({ code: 'inbox.sender_not_found', status: 404, detail: 'No accepted sender with this id in the account.' });
    }
}

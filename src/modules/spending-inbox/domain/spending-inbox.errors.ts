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

import { AppError } from '../../../shared/errors/app.error';

export class UnknownNoticeTypeError extends AppError {
    public constructor(type: string) {
        super({ code: 'notices.unknown_type', status: 422, detail: 'The notice type is not registered.', meta: { type } });
    }
}

export class InvalidUnsubscribeTokenError extends AppError {
    public constructor() {
        super({ code: 'notices.invalid_token', status: 404, detail: 'The unsubscribe link is not valid.' });
    }
}

export class NoticeTypeWithoutLineError extends AppError {
    public constructor(type: string) {
        super({
            code: 'notices.type_without_line',
            status: 500,
            detail: 'The notice type has no line renderer, so it cannot be raised in the notice center.',
            meta: { type }
        });
    }
}

export class NoticesDevRouteDisabledError extends AppError {
    public constructor() {
        super({ code: 'notices.dev_route_disabled', status: 404, detail: 'The notices development route only exists locally.' });
    }
}

export class InvalidNoticeExpiryError extends AppError {
    public constructor(type: string) {
        super({
            code: 'notices.invalid_expiry',
            status: 500,
            detail: 'The notice expiry is not a local date (YYYY-MM-DD).',
            meta: { type }
        });
    }
}

export class UnknownNoticeGroupError extends AppError {
    public constructor(group: string) {
        super({ code: 'notices.unknown_group', status: 422, detail: 'The notice group has no registered type.', meta: { group } });
    }
}

export class NoticeChannelUnavailableError extends AppError {
    public constructor(channel: string) {
        super({
            code: 'notices.channel_unavailable',
            status: 422,
            detail: 'The notice channel is not available to the signed-in person: WhatsApp needs a Premium account and a linked number.',
            meta: { channel }
        });
    }
}

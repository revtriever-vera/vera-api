export type MalvoFailureReason = 'unreachable' | 'timeout' | 'rate_limited' | 'server_error' | 'format_invalid' | 'unexpected_status';

export class MalvoAuthRejectedError extends Error {
    public constructor() {
        super('malvo_auth_rejected');
        this.name = 'MalvoAuthRejectedError';
    }
}

export class MalvoNotFoundError extends Error {
    public constructor() {
        super('malvo_not_found');
        this.name = 'MalvoNotFoundError';
    }
}

export class MalvoRequestRejectedError extends Error {
    public readonly httpStatus: number;

    public constructor(httpStatus: number) {
        super('malvo_request_rejected');
        this.name = 'MalvoRequestRejectedError';
        this.httpStatus = httpStatus;
    }
}

export class MalvoUnavailableError extends Error {
    public readonly retryAfterSeconds: number | null;
    public readonly httpStatus: number | null;
    public readonly reason: MalvoFailureReason;

    public constructor(reason: MalvoFailureReason, httpStatus: number | null, retryAfterSeconds: number | null) {
        super('malvo_unavailable');
        this.name = 'MalvoUnavailableError';
        this.reason = reason;
        this.httpStatus = httpStatus;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

export class MalvoItemInProgressError extends Error {
    public readonly providerStatus: string;

    public constructor(providerStatus: string) {
        super('malvo_item_in_progress');
        this.name = 'MalvoItemInProgressError';
        this.providerStatus = providerStatus;
    }
}

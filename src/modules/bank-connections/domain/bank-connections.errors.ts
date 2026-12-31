import { AppError } from '../../../shared/errors/app.error';

export class ProviderDisabledError extends AppError {
    public constructor() {
        super({
            code: 'connections.provider_disabled',
            status: 503,
            detail: 'The bank connection provider is not enabled in this environment.'
        });
    }
}

export class ConnectionNotFoundError extends AppError {
    public constructor(connectionId: string) {
        super({
            code: 'connections.connection_not_found',
            status: 404,
            detail: 'The bank connection does not exist.',
            meta: { connectionId }
        });
    }
}

export class SyncInProgressError extends AppError {
    public constructor(connectionId: string) {
        super({
            code: 'connections.sync_in_progress',
            status: 409,
            detail: 'A synchronization is already running for this connection.',
            meta: { connectionId }
        });
    }
}

export class SyncQueueUnavailableError extends AppError {
    public constructor() {
        super({
            code: 'connections.sync_unavailable',
            status: 503,
            detail: 'The synchronization could not be queued. Try again shortly.'
        });
    }
}

export class ItemNotFoundError extends AppError {
    public constructor(connectionId: string) {
        super({
            code: 'connections.item_not_found',
            status: 422,
            detail: 'The bank authorization is no longer active. Reconnect the bank to continue.',
            meta: { connectionId }
        });
    }
}

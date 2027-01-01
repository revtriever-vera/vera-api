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

export class InvalidCpfError extends AppError {
    public constructor() {
        super({
            code: 'connections.invalid_cpf',
            status: 400,
            detail: 'The provided CPF is not valid.'
        });
    }
}

export class InstitutionNotFoundError extends AppError {
    public constructor(connectorId: number) {
        super({
            code: 'connections.institution_not_found',
            status: 404,
            detail: 'The selected bank institution is not supported.',
            meta: { connectorId }
        });
    }
}

export class InstitutionUnavailableError extends AppError {
    public constructor(connectorId: number) {
        super({
            code: 'connections.institution_unavailable',
            status: 503,
            detail: 'The selected bank institution is currently unavailable.',
            meta: { connectorId }
        });
    }
}

export class ConnectionCreationInProgressError extends AppError {
    public constructor(connectorId: number) {
        super({
            code: 'connections.creation_in_progress',
            status: 409,
            detail: 'A connection for this bank is already being created.',
            meta: { connectorId }
        });
    }
}

export class ProviderUnavailableError extends AppError {
    public constructor(retryAfterSeconds?: number) {
        super({
            code: 'connections.provider_unavailable',
            status: 503,
            detail: 'The bank provider is temporarily unavailable. Try again shortly.',
            retryAfterSeconds
        });
    }
}

export class WebhookNotFoundError extends AppError {
    public constructor() {
        super({
            code: 'connections.webhook_not_found',
            status: 404,
            detail: 'Bank webhooks are not active in this environment.'
        });
    }
}

export class WebhookUnauthorizedError extends AppError {
    public constructor() {
        super({
            code: 'connections.webhook_unauthorized',
            status: 401,
            detail: 'The webhook signature could not be verified.'
        });
    }
}

export class InvalidWebhookPayloadError extends AppError {
    public constructor() {
        super({
            code: 'connections.invalid_webhook_payload',
            status: 400,
            detail: 'The webhook body is not valid.'
        });
    }
}

import { AppError } from '../../shared/errors/app.error';

type GatewayPrivacyFailure = 'no_zdr_providers_available';
export const NO_ZDR_PROVIDERS: GatewayPrivacyFailure = 'no_zdr_providers_available';

export class LlmProviderDisabledError extends AppError {
    public constructor() {
        super({ code: 'ai.provider_disabled', status: 503, detail: 'No language model credentials are configured for this company.' });
    }
}

export class LlmProviderUnavailableError extends AppError {
    public constructor(
        public readonly reason: string,
        public readonly attempts: number,
        cause?: unknown
    ) {
        super({
            code: 'ai.provider_unavailable',
            status: 503,
            detail:
                reason === NO_ZDR_PROVIDERS
                    ? 'No provider meets the required privacy settings. The request was not retried.'
                    : 'The language model provider did not answer after the retries.',
            meta: { reason, attempts },
            cause
        });
    }
}

export function isGatewayPrivacyRefusal(error: unknown): boolean {
    return error instanceof LlmProviderUnavailableError && error.reason === NO_ZDR_PROVIDERS;
}

export class LlmInvalidResponseError extends AppError {
    public constructor(task: string) {
        super({
            code: 'ai.invalid_response',
            status: 502,
            detail: 'The language model answered with content the task cannot use.',
            meta: { task }
        });
    }
}

export class LlmRepeatedRequestError extends AppError {
    public constructor(task: string, answered: number) {
        super({
            code: 'ai.repeated_request',
            status: 429,
            detail: 'The same request was already answered too many times in the last 24 hours.',
            meta: { task, answered }
        });
    }
}

export class LlmUnknownTaskError extends AppError {
    public constructor(task: string) {
        super({ code: 'ai.unknown_task', status: 500, detail: 'The task is not in the language model catalog.', meta: { task } });
    }
}

export class LlmUnsupportedContentError extends AppError {
    public constructor(task: string, mediaType: string) {
        super({
            code: 'ai.unsupported_content',
            status: 422,
            detail: 'The configured language model driver cannot receive this kind of content.',
            meta: { task, mediaType }
        });
    }
}

export class LlmTranscriptionUnavailableError extends AppError {
    public constructor(driver: string, reason: 'driver' | 'unpriced' = 'driver') {
        super({
            code: 'ai.transcription_unavailable',
            status: 503,
            detail: 'This installation does not transcribe audio.',
            meta: { driver, reason }
        });
    }
}

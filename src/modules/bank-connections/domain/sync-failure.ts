import { MalvoAuthRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';

export function isRateLimited(error: unknown): error is MalvoUnavailableError {
    return error instanceof MalvoUnavailableError && error.reason === 'rate_limited';
}

export function isFatalSyncError(error: unknown): boolean {
    return error instanceof MalvoAuthRejectedError || isRateLimited(error);
}

export function errorNameOf(error: unknown): string {
    return error instanceof Error ? error.name : 'unknown';
}

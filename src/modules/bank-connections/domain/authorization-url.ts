import { stripTrailing } from '../../../shared/utils/strip-trailing';

const HTTPS_PROTOCOL: string = 'https:';
const MAX_AUTHORIZATION_URL_LENGTH: number = 4096;
const BANK_RETURN_PATH: string = '/bank-return';

function parseHttpsUrl(raw: string): URL | null {
    try {
        const parsed: URL = new URL(raw);
        const valid: boolean =
            parsed.protocol === HTTPS_PROTOCOL && parsed.username === '' && parsed.password === '' && parsed.hostname !== '';
        return valid ? parsed : null;
    } catch {
        return null;
    }
}

export function sanitizeAuthorizationUrl(raw: string | null | undefined): string | null {
    const candidate: string = (raw ?? '').trim();
    if (candidate.length === 0 || candidate.length > MAX_AUTHORIZATION_URL_LENGTH) {
        return null;
    }
    const parsed: URL | null = parseHttpsUrl(candidate);
    if (parsed === null || parsed.href.length > MAX_AUTHORIZATION_URL_LENGTH) {
        return null;
    }
    return parsed.href;
}

export function buildOauthRedirectUri(appUrl: string, connectionId: string): string | null {
    const parsed: URL | null = parseHttpsUrl(appUrl.trim());
    if (parsed === null) {
        return null;
    }
    const host: string = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost')) {
        return null;
    }
    return `${stripTrailing(parsed.href, '/')}${BANK_RETURN_PATH}?connection=${encodeURIComponent(connectionId)}`;
}

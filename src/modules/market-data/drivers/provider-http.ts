import { ProviderError } from '../domain/market-data.errors';

const PROVIDER_MESSAGE_MAX_LENGTH: number = 200;

export async function requestJson(url: string, headers: Readonly<Record<string, string>>, timeoutMs: number): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
        throw ProviderError.unreachable();
    }
    if (!response.ok) {
        throw ProviderError.ofStatus(response.status);
    }
    try {
        return await response.json();
    } catch {
        throw ProviderError.formatInvalid();
    }
}

export async function requestJsonReadingError(url: string, headers: Readonly<Record<string, string>>, timeoutMs: number): Promise<unknown> {
    let response: Response;
    try {
        response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
        throw ProviderError.unreachable();
    }
    if (!response.ok) {
        throw ProviderError.ofStatus(response.status, await providerMessageOf(response));
    }
    try {
        return await response.json();
    } catch {
        throw ProviderError.formatInvalid();
    }
}

async function providerMessageOf(response: Response): Promise<string | null> {
    try {
        const body: unknown = await response.json();
        if (typeof body !== 'object' || body === null || !('message' in body) || typeof body.message !== 'string') {
            return null;
        }
        return body.message.slice(0, PROVIDER_MESSAGE_MAX_LENGTH);
    } catch {
        return null;
    }
}

export async function requestBytes(
    url: string,
    headers: Readonly<Record<string, string>>,
    timeoutMs: number,
    maxBytes: number
): Promise<Uint8Array> {
    let response: Response;
    try {
        response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
        throw ProviderError.unreachable();
    }
    if (!response.ok) {
        throw ProviderError.ofStatus(response.status);
    }
    try {
        const bytes: Uint8Array = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength > maxBytes) {
            throw ProviderError.formatInvalid();
        }
        return bytes;
    } catch (error: unknown) {
        throw error instanceof ProviderError ? error : ProviderError.unreachable();
    }
}

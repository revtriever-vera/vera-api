import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { Injectable } from '@nestjs/common';
import { HmacPort } from '../../../core/crypto/hmac.port';
import { BankLogoImage, INSTITUTION_LOGO_PATH_PREFIX, localLogo, localLogoPath } from '../../issuers/services/bank-brand';
import { IssuerDirectoryService } from '../../issuers/services/issuer-directory.service';
import { InstitutionLogoNotFoundError } from '../domain/transactions.errors';

export { INSTITUTION_LOGO_PATH_PREFIX };
export type InstitutionLogoImage = BankLogoImage;

interface ProviderLogo {
    readonly url: string;
    readonly fallbackId: string;
}

interface CacheEntry {
    readonly image: InstitutionLogoImage | null;
    readonly expiresAt: number;
}

const FALLBACK_SEPARATOR: string = '|';
const SEPARATOR: string = '.';
const FETCH_TIMEOUT_MS: number = 5000;
const MAX_URL_LENGTH: number = 500;
const MAX_BYTES: number = 512 * 1024;
const MAX_ENTRIES: number = 256;
const HIT_TTL_MS: number = 24 * 60 * 60 * 1000;
const MISS_TTL_MS: number = 10 * 60 * 1000;
const IMAGE_TYPES: ReadonlySet<string> = new Set<string>(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

@Injectable()
export class InstitutionLogoService {
    private readonly cache: Map<string, CacheEntry> = new Map<string, CacheEntry>();

    public constructor(
        private readonly hmac: HmacPort,
        private readonly issuers: IssuerDirectoryService
    ) {}

    public pathFor(logoUrl: string | null, institutionName: string | null): string | null {
        const bankId: string | null = this.issuers.bankNamed(institutionName)?.id ?? null;
        const fallback: string | null = localLogoPath(bankId);
        if (logoUrl === null || !isProviderUrl(logoUrl) || this.cachedImage(logoUrl) === null) {
            return fallback;
        }
        const payload: string = bankId === null || fallback === null ? logoUrl : `${bankId}${FALLBACK_SEPARATOR}${logoUrl}`;
        const body: string = Buffer.from(payload).toString('base64url');
        return `${INSTITUTION_LOGO_PATH_PREFIX}${body}${SEPARATOR}${this.hmac.sha256Hex(body)}`;
    }

    public async load(token: string): Promise<InstitutionLogoImage> {
        const local: BankLogoImage | null = localLogo(token);
        if (local !== null) {
            return local;
        }
        const provider: ProviderLogo | null = this.verify(token);
        if (provider === null) {
            throw new InstitutionLogoNotFoundError();
        }
        return (await this.providerImage(provider.url)) ?? localLogo(provider.fallbackId) ?? this.fail();
    }

    private cachedImage(url: string): InstitutionLogoImage | null | undefined {
        const cached: CacheEntry | undefined = this.cache.get(url);
        return cached !== undefined && cached.expiresAt > Date.now() ? cached.image : undefined;
    }

    private async providerImage(url: string): Promise<InstitutionLogoImage | null> {
        const cached: InstitutionLogoImage | null | undefined = this.cachedImage(url);
        if (cached !== undefined) {
            return cached;
        }
        const image: InstitutionLogoImage | null = await this.download(url);
        this.remember(url, image);
        return image;
    }

    private fail(): never {
        throw new InstitutionLogoNotFoundError();
    }

    private verify(token: string): ProviderLogo | null {
        const [body, signature, ...rest]: string[] = token.split(SEPARATOR);
        if (body === undefined || signature === undefined || rest.length > 0) {
            return null;
        }
        const expected: Buffer = Buffer.from(this.hmac.sha256Hex(body));
        const received: Buffer = Buffer.from(signature);
        if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
            return null;
        }
        return providerLogoOf(Buffer.from(body, 'base64url').toString());
    }

    private async download(url: string): Promise<InstitutionLogoImage | null> {
        try {
            const response: Response = await fetch(url, {
                redirect: 'error',
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
                headers: { accept: 'image/png,image/jpeg,image/webp,image/gif' }
            });
            const contentType: string = mediaTypeOf(response);
            if (!response.ok || !IMAGE_TYPES.has(contentType) || declaredLengthOf(response) > MAX_BYTES) {
                return null;
            }
            const content: Buffer = Buffer.from(await response.arrayBuffer());
            return content.length === 0 || content.length > MAX_BYTES ? null : { content, contentType };
        } catch {
            return null;
        }
    }

    private remember(url: string, image: InstitutionLogoImage | null): void {
        if (this.cache.size >= MAX_ENTRIES) {
            const oldest: string | undefined = this.cache.keys().next().value;
            if (oldest !== undefined) {
                this.cache.delete(oldest);
            }
        }
        this.cache.set(url, { image, expiresAt: Date.now() + (image === null ? MISS_TTL_MS : HIT_TTL_MS) });
    }
}

function providerLogoOf(payload: string): ProviderLogo | null {
    const separator: number = payload.indexOf(FALLBACK_SEPARATOR);
    const prefix: string = separator < 0 ? '' : payload.slice(0, separator);
    if (localLogoPath(prefix) === null) {
        return isProviderUrl(payload) ? { url: payload, fallbackId: '' } : null;
    }
    const url: string = payload.slice(separator + 1);
    return isProviderUrl(url) ? { url, fallbackId: prefix } : null;
}

function mediaTypeOf(response: Response): string {
    return (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function declaredLengthOf(response: Response): number {
    return Number(response.headers.get('content-length') ?? 0);
}

function isProviderUrl(value: string): boolean {
    try {
        const parsed: URL = new URL(value);
        return (
            parsed.protocol === 'https:' &&
            parsed.username === '' &&
            parsed.password === '' &&
            value.length <= MAX_URL_LENGTH &&
            isPublicHost(parsed.hostname)
        );
    } catch {
        return false;
    }
}

function isPublicHost(hostname: string): boolean {
    const bare: string = hostname.replace(/^\[|\]$/g, '');
    return isIP(bare) === 0 && bare !== 'localhost' && !bare.endsWith('.localhost') && !bare.endsWith('.internal');
}

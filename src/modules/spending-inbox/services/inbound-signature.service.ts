import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InboxSignatureInvalidError } from '../domain/spending-inbox.errors';

export const SIGNATURE_TOLERANCE_SECONDS: number = 300;
const MS_PER_SECOND: number = 1000;

interface ParsedSignature {
    readonly timestamp: number;
    readonly digests: readonly string[];
}

function digestOf(value: string): Buffer {
    return createHash('sha256').update(value).digest();
}

function sameText(left: string, right: string): boolean {
    return timingSafeEqual(digestOf(left), digestOf(right));
}

function parseSignature(header: string | null): ParsedSignature | null {
    if (header === null) {
        return null;
    }
    const parts: string[] = header.split(',').map((part: string): string => part.trim());
    const timestamp: number = Number(parts.find((part: string): boolean => part.startsWith('t='))?.slice(2));
    const digests: string[] = parts.filter((part: string): boolean => part.startsWith('v1=')).map((part: string): string => part.slice(3));
    return Number.isInteger(timestamp) && digests.length > 0 ? { timestamp, digests } : null;
}

export interface SignedContent {
    readonly body: Buffer;
    readonly recipient?: string;
}

export function signInbound(secret: string, timestamp: number, content: SignedContent): string {
    const hmac: ReturnType<typeof createHmac> = createHmac('sha256', secret).update(`${String(timestamp)}.`);
    if (content.recipient !== undefined) {
        hmac.update(`${content.recipient}\n`);
    }
    return hmac.update(content.body).digest('hex');
}

@Injectable()
export class InboundSignatureVerifier {
    public verify(secret: string, header: string | null, content: SignedContent, now: Date): void {
        const parsed: ParsedSignature | null = parseSignature(header);
        if (parsed === null) {
            throw new InboxSignatureInvalidError('bad_signature');
        }
        if (Math.abs(now.getTime() / MS_PER_SECOND - parsed.timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
            throw new InboxSignatureInvalidError('stale');
        }
        const expected: string = signInbound(secret, parsed.timestamp, content);
        if (!parsed.digests.some((digest: string): boolean => sameText(digest, expected))) {
            throw new InboxSignatureInvalidError('bad_signature');
        }
    }
}

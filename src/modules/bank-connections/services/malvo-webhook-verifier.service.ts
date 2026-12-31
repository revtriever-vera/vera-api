import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { bankConnectionsConfig } from '../config/bank-connections.config';

export const MALVO_SIGNATURE_TOLERANCE_SECONDS: number = 300;
const MS_PER_SECOND: number = 1000;
const UNIX_DIGITS: RegExp = /^\d+$/;

export type MalvoSignatureRefusal = 'not_configured' | 'bad_signature' | 'stale';

interface ParsedMalvoSignature {
    readonly timestamp: number;
    readonly digests: readonly string[];
}

function digestOf(value: string): Buffer {
    return createHash('sha256').update(value).digest();
}

function sameText(left: string, right: string): boolean {
    return timingSafeEqual(digestOf(left), digestOf(right));
}

function timestampOf(parts: readonly string[]): number | null {
    const timestamps: string[] = parts
        .filter((part: string): boolean => part.startsWith('t='))
        .map((part: string): string => part.slice(2));
    if (timestamps.length !== 1) {
        return null;
    }
    const raw: string | undefined = timestamps[0];
    if (raw === undefined || !UNIX_DIGITS.test(raw)) {
        return null;
    }
    const value: number = Number(raw);
    return Number.isSafeInteger(value) ? value : null;
}

function parseMalvoSignature(header: string | null): ParsedMalvoSignature | null {
    if (header === null) {
        return null;
    }
    const parts: string[] = header.split(',').map((part: string): string => part.trim());
    const timestamp: number | null = timestampOf(parts);
    const digests: string[] = parts
        .filter((part: string): boolean => part.startsWith('v1='))
        .map((part: string): string => part.slice(3))
        .filter((digest: string): boolean => digest.length > 0);
    return timestamp !== null && digests.length > 0 ? { timestamp, digests } : null;
}

@Injectable()
export class MalvoWebhookVerifierService {
    public constructor(@Inject(bankConnectionsConfig.KEY) private readonly config: ConfigType<typeof bankConnectionsConfig>) {}

    public refusalOf(rawBody: Buffer | string, header: string | null, now: Date = new Date()): MalvoSignatureRefusal | null {
        const secret: string | null = this.config.MALVO_WEBHOOK_SECRET;
        if (secret === null) {
            return 'not_configured';
        }
        const parsed: ParsedMalvoSignature | null = parseMalvoSignature(header);
        if (parsed === null) {
            return 'bad_signature';
        }
        if (Math.abs(now.getTime() / MS_PER_SECOND - parsed.timestamp) > MALVO_SIGNATURE_TOLERANCE_SECONDS) {
            return 'stale';
        }
        return this.matchesSecret(secret, parsed, rawBody) ? null : 'bad_signature';
    }

    private matchesSecret(secret: string, parsed: ParsedMalvoSignature, rawBody: Buffer | string): boolean {
        const expected: string = createHmac('sha256', secret)
            .update(`${String(parsed.timestamp)}.`)
            .update(rawBody)
            .digest('hex');
        return parsed.digests.some((digest: string): boolean => sameText(digest, expected));
    }
}

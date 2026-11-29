import { describe, expect, it } from 'vitest';
import { InboxSignatureInvalidError } from '../domain/spending-inbox.errors';
import { InboundSignatureVerifier, SignedContent, signInbound } from './inbound-signature.service';

const SECRET: string = 'segredo-de-teste-com-mais-de-trinta-e-dois';
const NOW: Date = new Date('2026-11-28T12:00:00Z');
const T: number = Math.floor(NOW.getTime() / 1000);

function header(timestamp: number, content: SignedContent, secret: string = SECRET): string {
    return `t=${String(timestamp)},v1=${signInbound(secret, timestamp, content)}`;
}

const verifier: InboundSignatureVerifier = new InboundSignatureVerifier();

function refusal(signature: string | null, content: SignedContent): string | null {
    try {
        verifier.verify(SECRET, signature, content, NOW);
        return null;
    } catch (error: unknown) {
        return error instanceof InboxSignatureInvalidError ? String(error.meta?.['reason']) : 'other';
    }
}

describe('InboundSignatureVerifier', () => {
    it('accepts the signature of the timestamp, the recipient and the body', () => {
        const content: SignedContent = { recipient: 'extrato+abc@inbox.example.com', body: Buffer.from('raw message') };

        expect(refusal(header(T, content), content)).toBeNull();
    });

    it('refuses a missing, malformed, wrong or tampered signature', () => {
        const content: SignedContent = { body: Buffer.from('{"to":"x"}') };

        expect(refusal(null, content)).toBe('bad_signature');
        expect(refusal('v1=abc', content)).toBe('bad_signature');
        expect(refusal(header(T, content, `${SECRET}-outro`), content)).toBe('bad_signature');
        expect(refusal(header(T, content), { body: Buffer.from('{"to":"y"}') })).toBe('bad_signature');
    });

    it('binds the recipient: the same bytes for another recipient do not verify', () => {
        const signed: SignedContent = { recipient: 'a@x.example', body: Buffer.from('b.c') };

        expect(refusal(header(T, signed), { recipient: 'a@x.example.b', body: Buffer.from('c') })).toBe('bad_signature');
    });

    it('refuses a signature more than five minutes away from the clock', () => {
        const content: SignedContent = { body: Buffer.from('body') };

        expect(refusal(header(T - 301, content), content)).toBe('stale');
        expect(refusal(header(T + 301, content), content)).toBe('stale');
        expect(refusal(header(T - 299, content), content)).toBeNull();
    });
});

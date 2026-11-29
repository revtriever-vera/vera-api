import { describe, expect, it } from 'vitest';
import { addressOf, CODE_LENGTH, codeFromHex, codeOfRecipient } from './inbox-code';

const DOMAIN: string = 'inbox.example.com';

describe('inbox code', () => {
    it('turns 128 bits into 26 lower-case characters without ambiguous letters', () => {
        const code: string = codeFromHex('ffffffffffffffffffffffffffffffff' + 'aa');

        expect(code).toHaveLength(CODE_LENGTH);
        expect(code).toMatch(/^[0-9a-hjkmnp-tv-z]+$/);
        expect(codeFromHex('00000000000000000000000000000001')).toBe('0000000000000000000000000' + '1');
    });

    it('refuses fewer than 128 bits', () => {
        expect(() => codeFromHex('abc')).toThrow(RangeError);
    });

    it('reads the code back from the recipient of its own domain only', () => {
        const code: string = codeFromHex('0123456789abcdef0123456789abcdef');
        const address: string = addressOf(code, 'INBOX.example.com');

        expect(address).toBe(`extrato+${code}@${DOMAIN}`);
        expect(codeOfRecipient(` ${address.toUpperCase()} `, DOMAIN)).toBe(code);
        expect(codeOfRecipient(address, 'other.example.com')).toBeNull();
        expect(codeOfRecipient(`extrato@${DOMAIN}`, DOMAIN)).toBeNull();
        expect(codeOfRecipient(`extrato+${code}i@${DOMAIN}`, DOMAIN)).toBeNull();
        expect(codeOfRecipient(`outro+${code}@${DOMAIN}`, DOMAIN)).toBeNull();
    });
});

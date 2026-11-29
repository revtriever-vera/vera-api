import { INBOX_LOCAL_PART } from './spending-inbox.types';

const ALPHABET: string = '0123456789abcdefghjkmnpqrstvwxyz';
const BITS_PER_CHAR: number = 5;
const CODE_BITS: number = 128;
const HEX_PER_CODE: number = CODE_BITS / 4;

export const CODE_LENGTH: number = Math.ceil(CODE_BITS / BITS_PER_CHAR);

const CODE_PATTERN: RegExp = new RegExp(String.raw`^${INBOX_LOCAL_PART}\+([${ALPHABET}]{${String(CODE_LENGTH)}})@(.+)$`);

export function codeFromHex(hex: string): string {
    if (hex.length < HEX_PER_CODE) {
        throw new RangeError('the code needs 128 bits');
    }
    let value: bigint = BigInt(`0x${hex.slice(0, HEX_PER_CODE)}`);
    let code: string = '';
    for (let index: number = 0; index < CODE_LENGTH; index += 1) {
        code = `${ALPHABET.charAt(Number(value % 32n))}${code}`;
        value /= 32n;
    }
    return code;
}

export function addressOf(code: string, domain: string): string {
    return `${INBOX_LOCAL_PART}+${code}@${domain.toLowerCase()}`;
}

export function normalizeEmail(value: string): string {
    return value.trim().toLowerCase();
}

export function codeOfRecipient(recipient: string, domain: string): string | null {
    const match: RegExpExecArray | null = CODE_PATTERN.exec(normalizeEmail(recipient));
    if (match?.[2] !== domain.toLowerCase()) {
        return null;
    }
    return match[1] ?? null;
}

export const GMAIL_FORWARDING_SENDER: string = 'forwarding-noreply@google.com';

const SUBJECT_CODE: RegExp = /\((?:#|n[º°o]\.? ?)(\d{6,12})\)/i;
const TEXT_CODE: RegExp = /(?:confirmation code|c[oó]digo de confirma[cç][aã]o):? ?(\d{6,12})/i;

function codeIn(text: string | null, pattern: RegExp): string | null {
    return pattern.exec(text ?? '')?.[1] ?? null;
}

export function forwardingCodeOf(fromEmail: string, subject: string | null, text: string | null): string | null {
    if (fromEmail !== GMAIL_FORWARDING_SENDER) {
        return null;
    }
    return codeIn(subject, SUBJECT_CODE) ?? codeIn(text, TEXT_CODE);
}

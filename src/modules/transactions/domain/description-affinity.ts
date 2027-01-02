const EXACT_SCORE: number = 3;
const TOKEN_BASE_SCORE: number = 1;
const MIN_TOKEN_LENGTH: number = 3;
const MIN_COMPACT_SUBSTRING_LENGTH: number = 6;
const MIN_TOKEN_OVERLAP: number = 0.5;

export const CONFIDENT_AFFINITY: number = 1.5;

const STOP_WORDS: ReadonlySet<string> = new Set<string>([
    'CARTAO',
    'COM',
    'COMPRA',
    'CREDITO',
    'DAS',
    'DEBITO',
    'DEPOSITO',
    'DOC',
    'DOS',
    'ENVIADA',
    'ENVIADO',
    'PAGAMENTO',
    'PAGTO',
    'PARA',
    'PELA',
    'PELO',
    'PIX',
    'POR',
    'RECEBIDA',
    'RECEBIDO',
    'SAQUE',
    'TED',
    'TRANSFERENCIA'
]);

function compact(text: string): string {
    return text.replaceAll(' ', '');
}

function significantTokens(text: string): Set<string> {
    const result: Set<string> = new Set<string>();
    for (const token of text.split(' ')) {
        if (token.length >= MIN_TOKEN_LENGTH && !STOP_WORDS.has(token)) {
            result.add(token);
        }
    }
    return result;
}

function sharedCount(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
    const smaller: ReadonlySet<string> = left.size <= right.size ? left : right;
    const larger: ReadonlySet<string> = left.size <= right.size ? right : left;
    let shared: number = 0;
    for (const token of smaller) {
        if (larger.has(token)) {
            shared += 1;
        }
    }
    return shared;
}

function tokenAffinity(leftTokens: ReadonlySet<string>, rightTokens: ReadonlySet<string>): number {
    const overlap: number = sharedCount(leftTokens, rightTokens) / Math.min(leftTokens.size, rightTokens.size);
    return overlap >= MIN_TOKEN_OVERLAP ? TOKEN_BASE_SCORE + overlap : overlap;
}

function isExactMatch(left: string, right: string, leftCompact: string, rightCompact: string): boolean {
    return left === right || (leftCompact.length > 0 && leftCompact === rightCompact);
}

function hasCompactSubstring(leftCompact: string, rightCompact: string): boolean {
    if (Math.min(leftCompact.length, rightCompact.length) < MIN_COMPACT_SUBSTRING_LENGTH) {
        return false;
    }
    return leftCompact.includes(rightCompact) || rightCompact.includes(leftCompact);
}

export function descriptionAffinity(left: string, right: string): number {
    if (left.length === 0 || right.length === 0) {
        return 0;
    }
    const leftCompact: string = compact(left);
    const rightCompact: string = compact(right);
    if (isExactMatch(left, right, leftCompact, rightCompact)) {
        return EXACT_SCORE;
    }
    const leftTokens: Set<string> = significantTokens(left);
    const rightTokens: Set<string> = significantTokens(right);
    if (leftTokens.size === 0 || rightTokens.size === 0) {
        return 0;
    }
    const score: number = tokenAffinity(leftTokens, rightTokens);
    return score === 0 && hasCompactSubstring(leftCompact, rightCompact) ? CONFIDENT_AFFINITY : score;
}

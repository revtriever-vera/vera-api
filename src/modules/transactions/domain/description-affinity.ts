const EXACT_SCORE: number = 3;

export const CONFIDENT_AFFINITY: number = 2;

const PREPOSITIONS: ReadonlySet<string> = new Set<string>([
    'A',
    'ANTE',
    'AO',
    'AOS',
    'APOS',
    'AS',
    'ATE',
    'COM',
    'CONTRA',
    'DA',
    'DAS',
    'DE',
    'DESDE',
    'DO',
    'DOS',
    'EM',
    'ENTRE',
    'NA',
    'NAS',
    'NO',
    'NOS',
    'PARA',
    'PELA',
    'PELAS',
    'PELO',
    'PELOS',
    'PERANTE',
    'POR',
    'SEM',
    'SOB',
    'SOBRE',
    'TRAS'
]);

function compact(text: string): string {
    return text.replaceAll(' ', '');
}

function significantTokens(text: string): Set<string> {
    const result: Set<string> = new Set<string>();
    for (const token of text.split(' ')) {
        if (token.length > 0 && !PREPOSITIONS.has(token)) {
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
    const smaller: number = Math.min(leftTokens.size, rightTokens.size);
    const shared: number = sharedCount(leftTokens, rightTokens);
    return shared === smaller ? CONFIDENT_AFFINITY : shared / smaller;
}

function isExactMatch(left: string, right: string, leftCompact: string, rightCompact: string): boolean {
    return left === right || (leftCompact.length > 0 && leftCompact === rightCompact);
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
    return tokenAffinity(leftTokens, rightTokens);
}

const UNITS: Readonly<Record<string, number>> = {
    zero: 0,
    um: 1,
    uma: 1,
    dois: 2,
    duas: 2,
    tres: 3,
    quatro: 4,
    cinco: 5,
    seis: 6,
    sete: 7,
    oito: 8,
    nove: 9,
    dez: 10,
    onze: 11,
    doze: 12,
    treze: 13,
    catorze: 14,
    quatorze: 14,
    quinze: 15,
    dezesseis: 16,
    dezessete: 17,
    dezoito: 18,
    dezenove: 19,
    vinte: 20,
    trinta: 30,
    quarenta: 40,
    cinquenta: 50,
    sessenta: 60,
    setenta: 70,
    oitenta: 80,
    noventa: 90,
    cem: 100,
    cento: 100,
    duzentos: 200,
    trezentos: 300,
    quatrocentos: 400,
    quinhentos: 500,
    seiscentos: 600,
    setecentos: 700,
    oitocentos: 800,
    novecentos: 900,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    fifteen: 15,
    twenty: 20,
    thirty: 30,
    forty: 40,
    fifty: 50,
    hundred: 100
};

const THOUSAND_WORDS: ReadonlySet<string> = new Set(['mil', 'thousand']);
const JOINERS: ReadonlySet<string> = new Set(['e', 'and']);
const THOUSAND: number = 1_000;

function isNumberWord(token: string | undefined): boolean {
    return token !== undefined && (UNITS[token] !== undefined || THOUSAND_WORDS.has(token));
}

function tokensOf(text: string): string[] {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .replace(/(\d)([a-z])/g, '$1 $2')
        .replace(/([a-z])(\d)/g, '$1 $2')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(' ')
        .filter((token: string): boolean => token.length > 0);
}

function valueOfRun(run: readonly string[]): number {
    let total: number = 0;
    let current: number = 0;
    for (const token of run) {
        if (THOUSAND_WORDS.has(token)) {
            total += Math.max(current, 1) * THOUSAND;
            current = 0;
            continue;
        }
        current += UNITS[token] ?? 0;
    }
    return total + current;
}

function wordValue(token: string): number {
    return THOUSAND_WORDS.has(token) ? THOUSAND : (UNITS[token] ?? 0);
}

function stepOf(tokens: readonly string[], at: number, last: number): number {
    const joined: boolean = JOINERS.has(tokens[at] ?? '');
    const next: string | undefined = tokens[joined ? at + 1 : at];
    if (next === undefined || !isNumberWord(next)) {
        return 0;
    }
    const value: number = wordValue(next);
    if (value !== THOUSAND && value >= last) {
        return 0;
    }
    return joined ? 2 : 1;
}

function runEnd(tokens: readonly string[], start: number): number {
    let end: number = start + 1;
    let last: number = wordValue(tokens[start] ?? '');
    let step: number = stepOf(tokens, end, last);
    while (step > 0) {
        last = wordValue(tokens[end + step - 1] ?? '');
        end += step;
        step = stepOf(tokens, end, last);
    }
    return end;
}

function withoutJoiners(run: readonly string[]): string[] {
    return run.filter((part: string): boolean => !JOINERS.has(part));
}

function withDigits(tokens: readonly string[]): string[] {
    const out: string[] = [];
    let index: number = 0;
    while (index < tokens.length) {
        const token: string = tokens[index] ?? '';
        if (!isNumberWord(token)) {
            out.push(token);
            index += 1;
            continue;
        }
        const end: number = runEnd(tokens, index);
        out.push(String(valueOfRun(withoutJoiners(tokens.slice(index, end)))));
        index = end;
    }
    return out;
}

export function normalizedTokensOf(text: string): string[] {
    return withDigits(tokensOf(text));
}

export function missingKeywords(transcript: string, keywords: readonly string[]): string[] {
    const found: ReadonlySet<string> = new Set(normalizedTokensOf(transcript));
    return keywords.filter((keyword: string): boolean => normalizedTokensOf(keyword).some((token: string): boolean => !found.has(token)));
}

export function transcriptHits(transcript: string, keywords: readonly string[], expectEmpty: boolean): boolean {
    if (expectEmpty) {
        return normalizedTokensOf(transcript).length === 0;
    }
    return missingKeywords(transcript, keywords).length === 0;
}

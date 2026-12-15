export interface AskDraft {
    readonly text: string;
    readonly tool: string | null;
}

export type AskDraftListener = (draft: AskDraft) => void;

const EMPHASIS: string = '**';
const MARKER_OPEN: string = '[[';
const MARKER_CLOSE: string = ']]';
const TABLE_ROW_START: string = '|';
const WHITESPACE: RegExp = /\s/;
const TRAILING_NUMBER: RegExp = /\d(?:\*\*)?$/;
const CURRENCY: RegExp = /[$€]$/;
const LINK_AT_START: RegExp = /^\[[^\]\n]*\]\([^)\s]*\)/;

function lastWhitespaceOf(text: string): number {
    for (let index: number = text.length - 1; index >= 0; index -= 1) {
        if (WHITESPACE.test(text.charAt(index))) {
            return index;
        }
    }
    return 0;
}

function completeWordsOf(text: string): string {
    const lineStart: number = text.lastIndexOf('\n') + 1;
    if (text.slice(lineStart).trimStart().startsWith(TABLE_ROW_START)) {
        return text.slice(0, Math.max(lineStart - 1, 0));
    }
    return text.slice(0, lastWhitespaceOf(text));
}

function withoutOpenEmphasis(text: string): string {
    const marks: number = text.split(EMPHASIS).length - 1;
    return marks % 2 === 0 ? text : text.slice(0, text.lastIndexOf(EMPHASIS));
}

function withoutOpenMarker(text: string): string {
    const open: number = text.lastIndexOf(MARKER_OPEN);
    return open > text.lastIndexOf(MARKER_CLOSE) ? text.slice(0, open) : text;
}

function linkStartOf(text: string): number {
    for (let index: number = text.length - 1; index >= 0; index -= 1) {
        const single: boolean = text.charAt(index) === '[' && text.charAt(index - 1) !== '[' && text.charAt(index + 1) !== '[';
        if (single) {
            return index;
        }
    }
    return -1;
}

function withoutOpenLink(text: string): string {
    const start: number = linkStartOf(text);
    if (start < 0 || LINK_AT_START.test(text.slice(start))) {
        return text;
    }
    return text.slice(0, start);
}

export function previewOf(written: string): string {
    const cut: string = withoutOpenEmphasis(withoutOpenLink(withoutOpenMarker(completeWordsOf(written)))).trimEnd();
    if (!TRAILING_NUMBER.test(cut)) {
        return cut;
    }
    const before: string = cut.slice(0, lastWhitespaceOf(cut)).trimEnd();
    return CURRENCY.test(before) ? cut : withoutOpenEmphasis(before).trimEnd();
}

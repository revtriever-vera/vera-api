import { createHash } from 'node:crypto';
import {
    DOCUMENT_TYPES,
    IgnoredLine,
    PARSED_SOURCES,
    ParsedInvestmentStatement,
    ParsedOperation,
    OperationDirection
} from './investment-statement.types';
import { B3_MARKET, CRYPTO_MARKET, US_MARKET, IgnoredLineView, NOTE_CODES, NoteView, StoredLine } from './investment-import.types';
import { looksLikeB3Ticker } from './ticker-shape';

const EVENT_KINDS: ReadonlySet<string> = new Set(['split', 'reverse_split']);

function occurrenceKey(operation: ParsedOperation): string {
    return [operation.matchKey, operation.direction, operation.kind].join('|');
}

function referenceKeyOf(operation: ParsedOperation): string {
    if (operation.externalRef === null) {
        return occurrenceKey(operation);
    }
    return createHash('sha256').update(operation.externalRef).digest('hex');
}

function isCryptoInPrint(statement: ParsedInvestmentStatement, operation: ParsedOperation): boolean {
    return (
        statement.source === PARSED_SOURCES.model &&
        statement.documentType === DOCUMENT_TYPES.screenshot &&
        !looksLikeB3Ticker(operation.ticker)
    );
}

function marketOf(statement: ParsedInvestmentStatement, operation: ParsedOperation): string {
    if (statement.source === PARSED_SOURCES.cryptoCsv || isCryptoInPrint(statement, operation)) {
        return CRYPTO_MARKET;
    }
    return statement.documentType === DOCUMENT_TYPES.foreignStatement ? US_MARKET : B3_MARKET;
}

function directionOf(operation: ParsedOperation): OperationDirection {
    return EVENT_KINDS.has(operation.kind) ? operation.direction : 'credit';
}

function lineOf(statement: ParsedInvestmentStatement, operation: ParsedOperation, index: number, reference: string): StoredLine {
    return {
        lineId: `L${String(index + 1)}`,
        lineNumber: index + 1,
        kind: operation.kind,
        incomeKind: operation.incomeKind,
        direction: directionOf(operation),
        tradeDate: operation.tradeDate,
        ticker: operation.ticker,
        quantity: operation.quantity,
        unitPrice: operation.unitPrice,
        grossMinor: operation.grossMinor,
        feesMinor: operation.feesMinor,
        currency: operation.currency,
        market: marketOf(statement, operation),
        sourceRef: `${statement.source}:${reference}`,
        check: operation.check ?? null,
        ...(operation.dollar === undefined ? {} : { dollar: operation.dollar })
    };
}

export function storedLinesOf(statement: ParsedInvestmentStatement): StoredLine[] {
    const seen: Map<string, number> = new Map();
    return statement.operations.map((operation: ParsedOperation, index: number): StoredLine => {
        const key: string = referenceKeyOf(operation);
        const occurrence: number = (seen.get(key) ?? 0) + 1;
        seen.set(key, occurrence);
        return lineOf(statement, operation, index, `${key}:${String(occurrence)}`);
    });
}

export function ignoredViewsOf(statement: ParsedInvestmentStatement): IgnoredLineView[] {
    return statement.ignored.map((line: IgnoredLine, index: number): IgnoredLineView => ({
        lineId: `I${String(index + 1)}`,
        status: 'ignored',
        reason: line.reason,
        tradeDate: line.tradeDate
    }));
}

export function notesOf(statement: ParsedInvestmentStatement): NoteView[] {
    const notes: NoteView[] = [];
    const candidates: readonly NoteView[] = [
        { code: NOTE_CODES.positionReportNotApplied, count: statement.positionAdjustments.length },
        { code: NOTE_CODES.fixedIncomePending, count: statement.fixedIncome.length },
        { code: NOTE_CODES.rowsRejected, count: statement.rejected.length },
        { code: NOTE_CODES.rowsIgnored, count: statement.ignored.length },
        ...statement.notes
    ];
    for (const candidate of candidates) {
        if (candidate.count > 0) {
            notes.push(candidate);
        }
    }
    return notes;
}

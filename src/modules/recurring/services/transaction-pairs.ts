import { findMirrorIds, findMirrorPairs, findRefundPairs, PairCandidate } from '../domain/eligible-transactions';
import { REFUND_MAX_DAYS } from '../domain/recurring.types';

export const PAIR_WINDOW_DAYS: number = REFUND_MAX_DAYS;
export const PAYMENT_DAYS: number = 4;
const REFUND: RegExp = /^(?:ESTORNO|DEVOLUCAO|REEMBOLSO)\b/;
const PAYMENT: RegExp = /^(?:PAGAMENTO (?:EFETUADO|ONLINE|EM CONTA|RECEBIDO)|PAGTO COBRANCA|PGTO DEBITO CONTA|INCLUSAO DE PAGAMENTO)\b/;

export type PaymentCredits = ReadonlyMap<string, PairCandidate>;

export interface TransactionPairs {
    readonly transfers: ReadonlySet<string>;
    readonly refundOf: ReadonlyMap<string, string>;
    readonly paymentCredits: PaymentCredits;
    readonly cardCredits: ReadonlySet<string>;
}

interface LedgerCandidate extends Omit<PairCandidate, 'dictionaryPattern'> {
    readonly isCard: boolean;
    readonly categoryKind: string | null;
    readonly categoryKey: string | null;
}

function forPairing(row: LedgerCandidate): PairCandidate {
    const explicitRefund: boolean = row.amountMinor > 0 && REFUND.test(row.normalizedDescription);
    const normalizedDescription: string = explicitRefund ? row.normalizedDescription.replace(/["'“”‘’]/g, '') : row.normalizedDescription;
    return { ...row, normalizedDescription, explicitRefund, dictionaryPattern: null };
}

function isPaymentCredit(row: LedgerCandidate): boolean {
    return row.isCard && row.amountMinor > 0 && (row.categoryKey === 'card_payment' || PAYMENT.test(row.normalizedDescription));
}

function unclassified(row: LedgerCandidate): boolean {
    return row.categoryKind === null && row.categoryKey === null;
}

function possibleDebit(row: LedgerCandidate): boolean {
    return !row.isCard && row.amountMinor < 0 && unclassified(row);
}

function possibleCredit(row: LedgerCandidate): boolean {
    return row.isCard && row.amountMinor > 0 && unclassified(row) && !isPaymentCredit(row) && !REFUND.test(row.normalizedDescription);
}

function paymentCredits(rows: readonly LedgerCandidate[], credits: readonly LedgerCandidate[]): PaymentCredits {
    const debits: LedgerCandidate[] = rows.filter(
        (row: LedgerCandidate): boolean => !row.isCard && row.amountMinor < 0 && row.categoryKey === 'card_payment'
    );
    const paired: PaymentCredits = findMirrorPairs([...debits, ...credits].map(forPairing), PAYMENT_DAYS);
    const used: Set<string> = new Set(Array.from(paired.values(), (row: PairCandidate): string => row.id));
    const available: LedgerCandidate[] = credits.filter((row: LedgerCandidate): boolean => !used.has(row.id));
    const unpaid: LedgerCandidate[] = debits.filter((row: LedgerCandidate): boolean => !paired.has(row.id));
    const bank: LedgerCandidate[] = available.length === 0 ? [] : rows.filter(possibleDebit);
    const card: LedgerCandidate[] = unpaid.length === 0 ? [] : rows.filter(possibleCredit);
    return new Map([
        ...paired,
        ...findMirrorPairs([...available, ...bank].map(forPairing), PAYMENT_DAYS),
        ...findMirrorPairs([...unpaid, ...card].map(forPairing), PAYMENT_DAYS)
    ]);
}

function refundablePairs(rows: readonly LedgerCandidate[]): Pick<TransactionPairs, 'transfers' | 'refundOf'> {
    const bank: PairCandidate[] = [];
    const refundable: PairCandidate[] = [];
    for (const row of rows) {
        const candidate: PairCandidate = forPairing(row);
        if (!row.isCard && !candidate.explicitRefund && (row.categoryKind === null || row.categoryKey === 'own_transfer')) {
            bank.push(candidate);
        }
        if (candidate.explicitRefund || (row.categoryKind !== 'transfer' && row.categoryKind !== 'income')) {
            refundable.push(candidate);
        }
    }
    const transfers: ReadonlySet<string> = findMirrorIds(bank);
    const remaining: PairCandidate[] = refundable.filter((row: PairCandidate): boolean => !transfers.has(row.id));
    return { transfers, refundOf: findRefundPairs(remaining) };
}

export function transactionPairs(rows: readonly LedgerCandidate[], fromDate: string): TransactionPairs {
    const credits: LedgerCandidate[] = rows.filter(isPaymentCredit);
    const payments: PaymentCredits = paymentCredits(rows, credits);
    const cardCredits: Set<string> = new Set(credits.map((row: LedgerCandidate): string => row.id));
    payments.forEach((row: PairCandidate): void => {
        cardCredits.add(row.id);
    });
    const local: LedgerCandidate[] = rows.filter(
        (row: LedgerCandidate): boolean =>
            row.date >= fromDate &&
            !payments.has(row.id) &&
            !cardCredits.has(row.id) &&
            row.categoryKey !== 'card_payment' &&
            row.categoryKey !== 'investments'
    );
    return { ...refundablePairs(local), paymentCredits: payments, cardCredits };
}

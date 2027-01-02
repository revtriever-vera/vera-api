import { findMirrorIds, findMirrorPairs, findRefundPairs, PairCandidate } from '../domain/eligible-transactions';
import { REFUND_MAX_DAYS } from '../domain/recurring.types';

export const PAIR_WINDOW_DAYS: number = REFUND_MAX_DAYS;
export const PAYMENT_DAYS: number = 4;
const REFUND: RegExp = /^(?:ESTORNO|DEVOLUCAO|REEMBOLSO)\b/;

export type PaymentCredits = ReadonlyMap<string, PairCandidate>;

export interface TransactionPairs {
    readonly transfers: ReadonlySet<string>;
    readonly refunds: ReadonlyMap<string, string>;
    readonly paymentCredits: PaymentCredits;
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

function paymentCredits(rows: readonly LedgerCandidate[]): PaymentCredits {
    const known: PairCandidate[] = rows
        .filter(
            (row: LedgerCandidate): boolean =>
                row.categoryKey === 'card_payment' && (row.isCard ? row.amountMinor > 0 : row.amountMinor < 0)
        )
        .map(forPairing);
    const paired: PaymentCredits = findMirrorPairs(known, PAYMENT_DAYS);
    const used: Set<PairCandidate> = new Set(paired.values());
    const credits: PairCandidate[] = known.filter((row: PairCandidate): boolean => row.amountMinor > 0 && !used.has(row));
    if (credits.length === 0) {
        return paired;
    }
    const unknown: PairCandidate[] = rows
        .filter((row: LedgerCandidate): boolean => !row.isCard && row.amountMinor < 0 && row.categoryKind === null)
        .map(forPairing);
    return new Map([...paired, ...findMirrorPairs([...credits, ...unknown], PAYMENT_DAYS)]);
}

export function transactionPairs(rows: readonly LedgerCandidate[], fromDate: string): TransactionPairs {
    const payments: PaymentCredits = paymentCredits(rows);
    const bank: PairCandidate[] = [];
    const refundable: PairCandidate[] = [];
    const local: LedgerCandidate[] = rows.filter(
        (row: LedgerCandidate): boolean =>
            row.date >= fromDate && !payments.has(row.id) && row.categoryKey !== 'card_payment' && row.categoryKey !== 'investments'
    );
    for (const row of local) {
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
    return { transfers, refunds: findRefundPairs(remaining), paymentCredits: payments };
}

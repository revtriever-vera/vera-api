import { findMirrorIds, findMirrorPairs, findRefundPairs, PairCandidate } from '../domain/eligible-transactions';
import { REFUND_MAX_DAYS } from '../domain/recurring.types';

export const PAIR_WINDOW_DAYS: number = REFUND_MAX_DAYS;

export interface TransactionPairs {
    readonly transfers: ReadonlySet<string>;
    readonly refunds: ReadonlyMap<string, string>;
    readonly paymentCredits: ReadonlyMap<string, string>;
}

interface LedgerCandidate extends Omit<PairCandidate, 'dictionaryPattern'> {
    readonly isCard: boolean;
    readonly categoryKind: string | null;
    readonly categoryKey: string | null;
}

function forPairing(row: LedgerCandidate): PairCandidate {
    return { ...row, dictionaryPattern: null };
}

export function transactionPairs(rows: readonly LedgerCandidate[]): TransactionPairs {
    const payments: PairCandidate[] = [];
    const bank: PairCandidate[] = [];
    const refundable: PairCandidate[] = [];
    for (const row of rows) {
        const candidate: PairCandidate = forPairing(row);
        if (row.categoryKey === 'card_payment') {
            payments.push(candidate);
            continue;
        }
        if (!row.isCard && (row.categoryKind === null || row.categoryKind === 'transfer')) {
            bank.push(candidate);
        }
        if (row.categoryKind !== 'transfer' && row.categoryKind !== 'income') {
            refundable.push(candidate);
        }
    }
    const transfers: ReadonlySet<string> = findMirrorIds(bank);
    const remaining: PairCandidate[] = refundable.filter((row: PairCandidate): boolean => !transfers.has(row.id));
    return { transfers, refunds: findRefundPairs(remaining), paymentCredits: findMirrorPairs(payments) };
}

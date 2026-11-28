import { Holding } from './portfolio.types';

export type UnknownValueReason = 'missing_quote' | 'missing_rate';

export const UNKNOWN_VALUE_REASONS: { readonly missingQuote: 'missing_quote'; readonly missingRate: 'missing_rate' } = {
    missingQuote: 'missing_quote',
    missingRate: 'missing_rate'
};

export interface UnknownValues {
    readonly holdings: number;
    readonly reasons: readonly UnknownValueReason[];
}

type ValueFlags = Pick<Holding, 'missingQuote' | 'missingRate'>;

function reasonOf(holding: ValueFlags): UnknownValueReason | null {
    if (holding.missingQuote) {
        return UNKNOWN_VALUE_REASONS.missingQuote;
    }
    return holding.missingRate ? UNKNOWN_VALUE_REASONS.missingRate : null;
}

export function unknownValuesOf(holdings: readonly ValueFlags[]): UnknownValues | null {
    const reasons: UnknownValueReason[] = holdings
        .map((holding: ValueFlags): UnknownValueReason | null => reasonOf(holding))
        .filter((reason: UnknownValueReason | null): reason is UnknownValueReason => reason !== null);
    if (reasons.length === 0) {
        return null;
    }
    const present: ReadonlySet<UnknownValueReason> = new Set<UnknownValueReason>(reasons);
    const order: readonly UnknownValueReason[] = Object.values(UNKNOWN_VALUE_REASONS);
    return { holdings: reasons.length, reasons: order.filter((reason: UnknownValueReason): boolean => present.has(reason)) };
}

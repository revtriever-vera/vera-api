import { mulDecimal, toMinor } from '../../../shared/utils/decimal.util';
import { OPERATION_KINDS, OperationInput } from './investment-operations.types';
import { TradeDateInFutureError } from './positions.errors';
import { normalizeDecimal } from './quantity';

export interface ManualBuyTerms {
    readonly assetId: string;
    readonly currency: string;
    readonly tradeDate: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly sourceRef: string;
}

export function assertTradeDateNotFuture(tradeDate: string, today: string): void {
    if (tradeDate > today) {
        throw new TradeDateInFutureError(tradeDate);
    }
}

type PlainBuyFields = Pick<
    OperationInput,
    | 'kind'
    | 'incomeKind'
    | 'direction'
    | 'settlementDate'
    | 'lineNumber'
    | 'feesMinor'
    | 'withheldTaxMinor'
    | 'fxRate'
    | 'grossBrlMinor'
    | 'dayTrade'
    | 'historyOnly'
>;

const PLAIN_BUY: PlainBuyFields = {
    kind: OPERATION_KINDS.buy,
    incomeKind: null,
    direction: null,
    settlementDate: null,
    lineNumber: 0,
    feesMinor: 0,
    withheldTaxMinor: null,
    fxRate: null,
    grossBrlMinor: null,
    dayTrade: false,
    historyOnly: false
};

export function manualBuyOf(terms: ManualBuyTerms): OperationInput {
    const quantity: string = normalizeDecimal(terms.quantity);
    const unitPrice: string = normalizeDecimal(terms.unitPrice);
    return {
        ...PLAIN_BUY,
        assetId: terms.assetId,
        tradeDate: terms.tradeDate,
        quantity,
        unitPrice,
        grossMinor: toMinor(mulDecimal(quantity, unitPrice), terms.currency),
        currency: terms.currency,
        sourceRef: terms.sourceRef
    };
}

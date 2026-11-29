import { DecimalUtil, mulDecimal, toMinor } from '../../../../shared/utils/decimal.util';
import { LINE_REASONS } from '../investment-import.types';
import { looksLikeB3Ticker } from '../ticker-shape';
import {
    FOREIGN_BLOCKS,
    ForeignExtras,
    NO_COST_EXTRAS,
    ForeignPosition,
    ParsedInvestmentStatement,
    ParsedOperation
} from '../investment-statement.types';

const USD: string = 'USD';
const BRL: string = 'BRL';
const TRADE_KINDS: ReadonlySet<string> = new Set(['buy', 'sell']);

function tradedSymbolsOf(statement: ParsedInvestmentStatement): ReadonlySet<string> {
    return new Set(
        statement.operations
            .filter((operation: ParsedOperation): boolean => TRADE_KINDS.has(operation.kind))
            .map((operation: ParsedOperation): string => operation.ticker)
    );
}

function isPositive(value: string | null): boolean {
    return value !== null && DecimalUtil.of(value).gt(0);
}

function summaryOnlyOf(extras: ForeignExtras, traded: ReadonlySet<string>): ForeignPosition[] {
    const seen: Set<string> = new Set();
    return extras.positions.filter((position: ForeignPosition): boolean => {
        const eligible: boolean =
            position.block === FOREIGN_BLOCKS.equities &&
            isPositive(position.quantity) &&
            isPositive(position.price) &&
            !traded.has(position.symbol) &&
            !seen.has(position.symbol);
        seen.add(position.symbol);
        return eligible;
    });
}

function pricingOf(
    position: ForeignPosition,
    tradeDate: string,
    currency: string
): Pick<ParsedOperation, 'unitPrice' | 'grossMinor' | 'matchKey'> {
    const unitPrice: string | null = position.price;
    return {
        unitPrice,
        grossMinor: unitPrice === null ? null : toMinor(mulDecimal(position.quantity, unitPrice), currency),
        matchKey: [tradeDate, position.symbol, 'buy', position.quantity, unitPrice ?? ''].join('|')
    };
}

function buyOf(position: ForeignPosition, tradeDate: string, currency: string): ParsedOperation {
    return {
        sheet: '',
        line: 0,
        kind: 'buy',
        incomeKind: null,
        direction: 'credit',
        tradeDate,
        ticker: position.symbol,
        productName: null,
        institution: null,
        market: null,
        quantity: position.quantity,
        ...NO_COST_EXTRAS,
        ...pricingOf(position, tradeDate, currency),
        currency,
        appliedToPosition: true,
        alreadyImported: false,
        check: LINE_REASONS.assumedCost
    };
}

/**
 * A position that only shows in the portfolio summary of a foreign statement (no trade in the month) becomes a
 * buy at the start of the period, priced by the summary and flagged `assumed_cost` for the user to review.
 */
export function assumedOperationsOf(statement: ParsedInvestmentStatement): ParsedOperation[] {
    const extras: ForeignExtras | undefined = statement.foreign;
    const tradeDate: string | null = extras?.periodStart ?? extras?.periodEnd ?? null;
    if (extras === undefined || tradeDate === null) {
        return [];
    }
    return summaryOnlyOf(extras, tradedSymbolsOf(statement)).map((position: ForeignPosition): ParsedOperation =>
        buyOf(position, tradeDate, USD)
    );
}

const SNAPSHOT_BLOCKS: ReadonlySet<string> = new Set([FOREIGN_BLOCKS.equities, FOREIGN_BLOCKS.crypto]);

function snapshotPriceOf(position: ForeignPosition, currency: string): string | null {
    return currency === BRL && isPositive(position.price) ? position.price : null;
}

function snapshotHoldingOf(position: ForeignPosition, envelopeCurrency: string): ForeignPosition | null {
    const currency: string = position.currency ?? envelopeCurrency;
    const price: string | null = snapshotPriceOf(position, currency);
    if (!SNAPSHOT_BLOCKS.has(position.block) || !isPositive(position.quantity)) {
        return null;
    }
    return price === null && looksLikeB3Ticker(position.symbol) ? null : { ...position, price, currency };
}

function snapshotHoldingsOf(positions: readonly ForeignPosition[], currency: string): ForeignPosition[] {
    const seen: Set<string> = new Set();
    return positions.flatMap((position: ForeignPosition): ForeignPosition[] => {
        const holding: ForeignPosition | null = seen.has(position.symbol) ? null : snapshotHoldingOf(position, currency);
        seen.add(position.symbol);
        return holding === null ? [] : [holding];
    });
}

/**
 * A portfolio snapshot (a print or a position PDF, no trades at all) becomes one buy per equity or crypto position held,
 * dated the day of the reading and flagged `assumed_cost`. The printed price is kept only on a position in reais. A stock
 * without it is left out; a crypto balance (a code that is not a B3 ticker) keeps the quantity alone, and the user fills
 * the average price later. A position the Vera already holds is ignored when the line is evaluated.
 */
export function snapshotOperationsOf(positions: readonly ForeignPosition[], currency: string, today: string): ParsedOperation[] {
    return snapshotHoldingsOf(positions, currency).map((position: ForeignPosition): ParsedOperation =>
        buyOf(position, today, position.currency ?? currency)
    );
}

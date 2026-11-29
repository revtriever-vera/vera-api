import { mulDecimal, toMinor } from '../../../shared/utils/decimal.util';
import type { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import { REPORTED_ASSET_KINDS, REPORTED_CURRENCY, ReportedAsset, ReportWindow, SaleMonth } from './tax-report.types';

/**
 * Lei 11.033/2004, art. 3º, I: the gain on stocks is exempt when the stocks sold in the month add up to at most R$ 20.000,00.
 * FII, ETF and BDR sales have no such exemption. Vera only flags the month; it never computes the gain or the tax.
 */
export const STOCK_SALES_EXEMPTION_LIMIT_MINOR: number = 2_000_000;

const SELL_OPERATION: string = 'sell';
const MONTH_LENGTH: number = 7;

export interface SaleMonthsInput {
    readonly window: ReportWindow;
    readonly operations: readonly LedgerOperation[];
    readonly assets: ReadonlyMap<string, ReportedAsset>;
}

interface MonthTotal {
    readonly holderUserId: string | null;
    readonly month: string;
    stocksSoldMinor: number;
    otherSoldMinor: number;
    unknownAmount: boolean;
}

interface Sale {
    readonly holderUserId: string | null;
    readonly month: string;
    readonly stock: boolean;
    readonly amountMinor: number | null;
}

export function saleAmountOf(operation: Pick<LedgerOperation, 'grossMinor' | 'quantity' | 'unitPrice'>): number | null {
    if (operation.grossMinor > 0) {
        return operation.grossMinor;
    }
    return operation.unitPrice === null ? null : toMinor(mulDecimal(operation.quantity, operation.unitPrice), REPORTED_CURRENCY);
}

function saleOf(operation: LedgerOperation, input: SaleMonthsInput): Sale | null {
    const asset: ReportedAsset | undefined = input.assets.get(operation.assetId);
    if (operation.kind !== SELL_OPERATION || asset === undefined || !operation.tradeDate.startsWith(`${String(input.window.year)}-`)) {
        return null;
    }
    return {
        holderUserId: operation.holderUserId,
        month: operation.tradeDate.slice(0, MONTH_LENGTH),
        stock: asset.kind === REPORTED_ASSET_KINDS.stock,
        amountMinor: saleAmountOf(operation)
    };
}

function addTo(totals: Map<string, MonthTotal>, sale: Sale): void {
    const key: string = `${sale.holderUserId ?? ''}|${sale.month}`;
    const total: MonthTotal = totals.get(key) ?? {
        holderUserId: sale.holderUserId,
        month: sale.month,
        stocksSoldMinor: 0,
        otherSoldMinor: 0,
        unknownAmount: false
    };
    const amountMinor: number = sale.amountMinor ?? 0;
    total.unknownAmount ||= sale.amountMinor === null;
    total.stocksSoldMinor += sale.stock ? amountMinor : 0;
    total.otherSoldMinor += sale.stock ? 0 : amountMinor;
    totals.set(key, total);
}

function saleMonthOf(total: MonthTotal): SaleMonth {
    return {
        month: total.month,
        stocksSoldMinor: total.stocksSoldMinor,
        otherSoldMinor: total.otherSoldMinor,
        review: total.unknownAmount || total.stocksSoldMinor > STOCK_SALES_EXEMPTION_LIMIT_MINOR || total.otherSoldMinor > 0,
        unknownAmount: total.unknownAmount
    };
}

export function saleMonthsByHolder(input: SaleMonthsInput): Map<string | null, SaleMonth[]> {
    const totals: Map<string, MonthTotal> = new Map();
    for (const operation of input.operations) {
        const sale: Sale | null = saleOf(operation, input);
        if (sale !== null) {
            addTo(totals, sale);
        }
    }
    const byHolder: Map<string | null, SaleMonth[]> = new Map();
    for (const total of totals.values()) {
        byHolder.set(total.holderUserId, [...(byHolder.get(total.holderUserId) ?? []), saleMonthOf(total)]);
    }
    for (const [holderUserId, months] of byHolder) {
        byHolder.set(
            holderUserId,
            months.toSorted((left: SaleMonth, right: SaleMonth): number => left.month.localeCompare(right.month))
        );
    }
    return byHolder;
}

import type { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import {
    HolderIncome,
    INCOME_REVIEW_REASONS,
    INCOME_SHEETS,
    INCOME_SOURCES,
    IncomeCodes,
    IncomeGroup,
    IncomeLine,
    IncomePayer,
    IncomeReviewReason,
    PayerAsset,
    REPORTED_ASSET_KINDS,
    REPORTED_CURRENCY,
    ReportedAssetKind,
    ReportWindow
} from './tax-report.types';

type IncomeKindOf = LedgerOperation['incomeKind'];

/**
 * Lei 15.270/2025: from the 2026 calendar year on, dividends above R$ 50.000,00 in a month, paid by the same company to the same
 * person, have 10% withheld at source. Vera only flags the payer; it never applies the withholding.
 */
export const DIVIDEND_WITHHOLDING_THRESHOLD_MINOR: number = 5_000_000;
export const DIVIDEND_WITHHOLDING_FROM_YEAR: number = 2026;

const INCOME_OPERATION: string = 'income';
const DIVIDEND: string = 'dividend';
const YIELD_KINDS: ReadonlySet<string> = new Set<string>(['interest', 'staking']);
const MONTH_LENGTH: number = 7;

interface CodedLine {
    readonly sheet: IncomeLine['sheet'];
    readonly code: keyof IncomeCodes;
    readonly label: string;
}

const CODED_LINES: Readonly<Record<string, CodedLine>> = {
    [`${REPORTED_ASSET_KINDS.stock}:dividend`]: { sheet: INCOME_SHEETS.exempt, code: 'dividend', label: 'Lucros e dividendos' },
    [`${REPORTED_ASSET_KINDS.stock}:jcp`]: {
        sheet: INCOME_SHEETS.exclusive,
        code: 'jcp',
        label: 'Juros sobre capital próprio, como creditado na B3'
    },
    [`${REPORTED_ASSET_KINDS.fii}:fii_income`]: { sheet: INCOME_SHEETS.exempt, code: 'fiiIncome', label: 'Rendimentos de FII' }
};

const CODED_ORDER: readonly (keyof IncomeCodes)[] = ['dividend', 'jcp', 'fiiIncome'];

const REVIEW_LABELS: Readonly<Record<IncomeReviewReason, string>> = {
    bdr_income: 'Rendimento de BDR não é isento. Confira com o informe.',
    etf_income: 'Provento de ETF não tem ficha definida aqui. Confira com o informe.',
    stock_other_income: 'Rendimento de ação que não é dividendo nem JCP. Confira com o informe.',
    fii_other_income: 'Provento de FII que não é rendimento. Confira com o informe.',
    interest_or_staking: 'Juros e staking não têm ficha nesta página. Confira com o informe.',
    outside_b3: 'Provento de ativo fora da B3 não entra nesta página. Confira com o informe.'
};

const REVIEW_BY_KIND: Readonly<Record<ReportedAssetKind, IncomeReviewReason>> = {
    stock: INCOME_REVIEW_REASONS.stockOtherIncome,
    fii: INCOME_REVIEW_REASONS.fiiOtherIncome,
    etf: INCOME_REVIEW_REASONS.etfIncome,
    bdr: INCOME_REVIEW_REASONS.bdrIncome
};

const REVIEW_ORDER: readonly IncomeReviewReason[] = Object.values(INCOME_REVIEW_REASONS);

export interface IncomeInput {
    readonly window: ReportWindow;
    readonly operations: readonly LedgerOperation[];
    readonly payers: ReadonlyMap<string, PayerAsset>;
    readonly codes: IncomeCodes;
}

interface RankedLine extends IncomeLine {
    readonly rank: number;
}

interface Credit {
    readonly holderUserId: string | null;
    readonly payer: PayerAsset;
    readonly line: RankedLine;
    readonly amountMinor: number;
    readonly month: string;
    readonly dividend: boolean;
}

interface PayerTotal {
    readonly holderUserId: string | null;
    readonly payer: PayerAsset;
    readonly line: RankedLine;
    amountMinor: number;
    readonly dividendsByMonth: Map<string, number>;
}

function reviewReasonOf(kind: ReportedAssetKind | null, incomeKind: IncomeKindOf): IncomeReviewReason {
    if (incomeKind !== null && YIELD_KINDS.has(incomeKind)) {
        return INCOME_REVIEW_REASONS.interestOrStaking;
    }
    return kind === null ? INCOME_REVIEW_REASONS.outsideB3 : REVIEW_BY_KIND[kind];
}

function rankedLineOf(kind: ReportedAssetKind | null, incomeKind: IncomeKindOf, codes: IncomeCodes): RankedLine {
    const coded: CodedLine | undefined = kind === null ? undefined : CODED_LINES[`${kind}:${incomeKind ?? ''}`];
    if (coded !== undefined) {
        return { sheet: coded.sheet, code: codes[coded.code], reason: null, label: coded.label, rank: CODED_ORDER.indexOf(coded.code) };
    }
    const reason: IncomeReviewReason = reviewReasonOf(kind, incomeKind);
    return {
        sheet: INCOME_SHEETS.review,
        code: null,
        reason,
        label: REVIEW_LABELS[reason],
        rank: CODED_ORDER.length + REVIEW_ORDER.indexOf(reason)
    };
}

export function incomeLineOf(kind: ReportedAssetKind | null, incomeKind: IncomeKindOf, codes: IncomeCodes): IncomeLine {
    const line: RankedLine = rankedLineOf(kind, incomeKind, codes);
    return { sheet: line.sheet, code: line.code, reason: line.reason, label: line.label };
}

export function creditDateOf(operation: LedgerOperation): string {
    return operation.settlementDate ?? operation.tradeDate;
}

function amountInBrlOf(operation: LedgerOperation): number | null {
    return operation.currency === REPORTED_CURRENCY ? operation.grossMinor : operation.grossBrlMinor;
}

function creditOf(operation: LedgerOperation, input: IncomeInput): Credit | null {
    const date: string = creditDateOf(operation);
    const payer: PayerAsset | undefined = input.payers.get(operation.assetId);
    const amountMinor: number | null = amountInBrlOf(operation);
    if (
        operation.kind !== INCOME_OPERATION ||
        !date.startsWith(`${String(input.window.year)}-`) ||
        payer === undefined ||
        amountMinor === null
    ) {
        return null;
    }
    return {
        holderUserId: operation.holderUserId,
        payer,
        line: rankedLineOf(payer.kind, operation.incomeKind, input.codes),
        amountMinor,
        month: date.slice(0, MONTH_LENGTH),
        dividend: operation.incomeKind === DIVIDEND
    };
}

function totalKeyOf(credit: Credit): string {
    return [credit.holderUserId ?? '', String(credit.line.rank), credit.payer.id].join('|');
}

function addTo(totals: Map<string, PayerTotal>, credit: Credit): void {
    const key: string = totalKeyOf(credit);
    const total: PayerTotal = totals.get(key) ?? {
        holderUserId: credit.holderUserId,
        payer: credit.payer,
        line: credit.line,
        amountMinor: 0,
        dividendsByMonth: new Map()
    };
    total.amountMinor += credit.amountMinor;
    if (credit.dividend) {
        total.dividendsByMonth.set(credit.month, (total.dividendsByMonth.get(credit.month) ?? 0) + credit.amountMinor);
    }
    totals.set(key, total);
}

function withholdingLikelyOf(total: PayerTotal, year: number): boolean {
    if (year < DIVIDEND_WITHHOLDING_FROM_YEAR) {
        return false;
    }
    return [...total.dividendsByMonth.values()].some((amount: number): boolean => amount > DIVIDEND_WITHHOLDING_THRESHOLD_MINOR);
}

function payerOf(total: PayerTotal, year: number): IncomePayer {
    return {
        assetId: total.payer.id,
        symbol: total.payer.symbol,
        name: total.payer.name,
        issuerCnpj: total.payer.issuerCnpj,
        amountMinor: total.amountMinor,
        withholdingLikely: withholdingLikelyOf(total, year)
    };
}

function comparePayers(left: IncomePayer, right: IncomePayer): number {
    return left.symbol.localeCompare(right.symbol) || left.assetId.localeCompare(right.assetId);
}

function groupsOf(totals: readonly PayerTotal[], year: number): IncomeGroup[] {
    const byRank: Map<number, { readonly line: RankedLine; readonly payers: IncomePayer[] }> = new Map();
    for (const total of totals) {
        const group: { readonly line: RankedLine; readonly payers: IncomePayer[] } = byRank.get(total.line.rank) ?? {
            line: total.line,
            payers: []
        };
        group.payers.push(payerOf(total, year));
        byRank.set(total.line.rank, group);
    }
    return [...byRank.entries()]
        .toSorted(([left]: [number, unknown], [right]: [number, unknown]): number => left - right)
        .map(([, group]: [number, { readonly line: RankedLine; readonly payers: IncomePayer[] }]): IncomeGroup => ({
            sheet: group.line.sheet,
            code: group.line.code,
            reason: group.line.reason,
            label: group.line.label,
            payers: group.payers.toSorted(comparePayers)
        }));
}

export const NO_INCOME: HolderIncome = { source: INCOME_SOURCES.none, groups: [] };

export function incomeByHolder(input: IncomeInput): Map<string | null, HolderIncome> {
    const totals: Map<string, PayerTotal> = new Map();
    for (const operation of input.operations) {
        const credit: Credit | null = creditOf(operation, input);
        if (credit !== null) {
            addTo(totals, credit);
        }
    }
    const byHolder: Map<string | null, PayerTotal[]> = new Map();
    for (const total of totals.values()) {
        byHolder.set(total.holderUserId, [...(byHolder.get(total.holderUserId) ?? []), total]);
    }
    return new Map(
        [...byHolder.entries()].map(([holderUserId, holderTotals]: [string | null, PayerTotal[]]): [string | null, HolderIncome] => [
            holderUserId,
            { source: INCOME_SOURCES.statement, groups: groupsOf(holderTotals, input.window.year) }
        ])
    );
}

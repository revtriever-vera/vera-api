import { DateUtil } from '../../../shared/utils/date.util';
import { Currency, FixedIncomeValuation, Indexer, TaxRegime } from './curve/curve.types';
import {
    FixedIncomeTitle,
    FixedIncomeTitleRow,
    FixedIncomeTitleView,
    TitleIssuerView,
    TitleKind,
    TitleLiquidity
} from './fixed-income.types';

export function toFixedIncomeTitle(row: FixedIncomeTitleRow): FixedIncomeTitle {
    return {
        id: row.id,
        kind: row.kind as TitleKind,
        name: row.name,
        issuerId: row.issuerId,
        holderUserId: row.holderUserId,
        liquidity: row.liquidity as TitleLiquidity | null,
        indexer: row.indexer as Indexer,
        rateBps: row.rateBps,
        currency: row.currency as Currency,
        appliedMinor: Number(row.appliedMinor),
        appliedAt: DateUtil.onlyLocalDateString(row.appliedAt),
        maturityDate: DateUtil.onlyLocalDateString(row.maturityDate),
        taxRegime: row.taxRegime as TaxRegime,
        isSample: row.isSample,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
    };
}

export function toFixedIncomeTitleView(
    title: FixedIncomeTitle,
    classId: string,
    valuation: FixedIncomeValuation,
    issuer: TitleIssuerView | null
): FixedIncomeTitleView {
    return {
        id: title.id,
        kind: title.kind,
        name: title.name,
        indexer: title.indexer,
        rateBps: title.rateBps,
        currency: title.currency,
        appliedMinor: title.appliedMinor,
        appliedAt: title.appliedAt,
        maturityDate: title.maturityDate,
        classId,
        holderUserId: title.holderUserId,
        liquidity: title.liquidity,
        issuer,
        needsIssuer: issuer === null,
        createdAt: title.createdAt.toISOString(),
        updatedAt: title.updatedAt.toISOString(),
        valuation
    };
}

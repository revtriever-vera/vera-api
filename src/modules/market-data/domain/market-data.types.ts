import { Selectable, Updateable } from 'kysely';
import {
    AssetPeriodCloses,
    AssetQuotes,
    DB,
    ExchangeRates,
    FundQuoteCoverage,
    FundQuotePoints,
    MarketIndexPoints,
    QuoteFetchFailures
} from '../../../core/database/generated/database.types';

export const QUOTE_PROVIDER_IDS = {
    brapi: 'brapi',
    finnhub: 'finnhub',
    twelvedata: 'twelvedata',
    alphavantage: 'alphavantage',
    coingecko: 'coingecko',
    mercadobitcoin: 'mercadobitcoin',
    tesouro: 'tesouro',
    cvm: 'cvm'
} as const;

export type QuoteProviderId = (typeof QUOTE_PROVIDER_IDS)[keyof typeof QUOTE_PROVIDER_IDS];

export const QUOTE_GROUPS = {
    brapi: 'brapi',
    usEquities: 'us_equities',
    coingecko: 'coingecko',
    tesouro: 'tesouro',
    cvm: 'cvm'
} as const;

export type QuoteGroup = (typeof QUOTE_GROUPS)[keyof typeof QUOTE_GROUPS];

export const SWEEP_GROUPS: readonly QuoteGroup[] = [QUOTE_GROUPS.brapi, QUOTE_GROUPS.usEquities, QUOTE_GROUPS.coingecko];

export const EVERY_RUN_GROUPS: ReadonlySet<QuoteGroup> = new Set<QuoteGroup>([QUOTE_GROUPS.cvm]);

export const GROUP_BY_PROVIDER: Readonly<Record<QuoteProviderId, QuoteGroup>> = {
    brapi: QUOTE_GROUPS.brapi,
    finnhub: QUOTE_GROUPS.usEquities,
    twelvedata: QUOTE_GROUPS.usEquities,
    alphavantage: QUOTE_GROUPS.usEquities,
    coingecko: QUOTE_GROUPS.coingecko,
    mercadobitcoin: QUOTE_GROUPS.coingecko,
    tesouro: QUOTE_GROUPS.tesouro,
    cvm: QUOTE_GROUPS.cvm
};

export const QUOTE_MARKETS = {
    b3: 'B3',
    us: 'US',
    crypto: 'CRYPTO',
    tesouro: 'TESOURO',
    cvm: 'CVM'
} as const;

export type QuoteMarket = (typeof QUOTE_MARKETS)[keyof typeof QUOTE_MARKETS];

export const HISTORY_PERIODS = { month: 'month', week: 'week' } as const;

export type HistoryPeriod = (typeof HISTORY_PERIODS)[keyof typeof HISTORY_PERIODS];

export const CLOSE_OUTCOMES = {
    found: 'found',
    notYetAvailable: 'not_yet_available',
    neverAvailable: 'never_available',
    transient: 'transient',
    deferred: 'deferred'
} as const;

export type CloseOutcome = (typeof CLOSE_OUTCOMES)[keyof typeof CLOSE_OUTCOMES];

export const FAILURE_STAGES = {
    request: 'request',
    parse: 'parse',
    notFound: 'not_found',
    budget: 'budget'
} as const;

export type FailureStage = (typeof FAILURE_STAGES)[keyof typeof FAILURE_STAGES];

export const FAILURE_REASONS = {
    unreachable: 'market-data.provider_unreachable',
    rateLimited: 'market-data.provider_rate_limited',
    unavailable: 'market-data.provider_unavailable',
    rejected: 'market-data.provider_rejected',
    formatInvalid: 'market-data.provider_format_invalid',
    symbolUnknown: 'market-data.symbol_unknown',
    budgetExhausted: 'market-data.budget_exhausted',
    exchangeRateUnavailable: 'market-data.exchange_rate_unavailable',
    unexpected: 'market-data.unexpected'
} as const;

export type FailureReason = (typeof FAILURE_REASONS)[keyof typeof FAILURE_REASONS];

export const BUDGET_WINDOWS = {
    minute: 'minute',
    day: 'day',
    month: 'month'
} as const;

export type BudgetWindow = (typeof BUDGET_WINDOWS)[keyof typeof BUDGET_WINDOWS];

export type BudgetLimits = Readonly<Partial<Record<BudgetWindow, number>>>;

export const FETCH_RESULTS = {
    ok: 'ok',
    failed: 'failed'
} as const;

export const SUPPORTED_RATE_CURRENCIES: readonly string[] = ['USD'];
export const BASE_CURRENCY: string = 'BRL';
export const PTAX_SOURCE: string = 'bcb-ptax';
export const MOCK_SOURCE: string = 'mock';
export const RATE_LOOKBACK_DAYS: number = 7;
export const USAGE_RETENTION_DAYS: number = 40;
export const QUOTES_MAX_IDS: number = 30;

export const MARKET_INDEX_SYMBOLS = { ibovespa: '^BVSP' } as const;

export type MarketIndexSymbol = (typeof MARKET_INDEX_SYMBOLS)[keyof typeof MARKET_INDEX_SYMBOLS];

export const MARKET_INDEX_SOURCES = { brapi: 'brapi', mock: 'mock' } as const;

export const MARKET_INDEX_RANGES = ['1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max'] as const;

export type MarketIndexRange = (typeof MARKET_INDEX_RANGES)[number];

export const MARKET_INDEX_INCREMENTAL_RANGE: MarketIndexRange = '1mo';
export const MARKET_INDEX_INCREMENTAL_MAX_GAP_DAYS: number = 25;

export interface MarketIndexClose {
    readonly date: string;
    readonly close: string;
}

export const MARKET_INDEX_READINGS = { ok: 'ok', notConfigured: 'not_configured', noData: 'no_data' } as const;

export type MarketIndexReadingState = (typeof MARKET_INDEX_READINGS)[keyof typeof MARKET_INDEX_READINGS];

export interface MarketIndexReading {
    readonly state: MarketIndexReadingState;
    readonly source: string;
    readonly points: readonly MarketIndexClose[];
}

export type StoredQuoteRow = Selectable<AssetQuotes>;
export type StoredRateRow = Selectable<ExchangeRates>;
export type MarketIndexPointRow = Selectable<MarketIndexPoints>;
export type QuoteFetchFailureRow = Selectable<QuoteFetchFailures>;

export interface QuotableAsset {
    readonly id: string;
    readonly market: string;
    readonly externalId: string;
    readonly symbol: string;
    readonly currency: string;
    readonly quotesProvider: string;
}

export interface QuoteRecord {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly source: string;
}

export interface UsageSlot {
    readonly provider: string;
    readonly windowKind: BudgetWindow;
    readonly windowStart: Date;
}

export interface StoredQuote {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly source: string;
    readonly stale: boolean;
}

export interface StoredRate {
    readonly currency: string;
    readonly brlPerUnit: string;
    readonly date: string;
    readonly source: string;
}

export interface QuoteWrite {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly source: string;
}

export interface RateWrite {
    readonly currency: string;
    readonly date: string;
    readonly brlPerUnit: string;
    readonly source: string;
}

export interface FailureWrite {
    readonly assetId: string | null;
    readonly provider: string;
    readonly stage: FailureStage;
    readonly reason: string;
}

export interface LatestQuotes {
    readonly quotes: ReadonlyMap<string, StoredQuote>;
    readonly pendingAssetIds: readonly string[];
}

export const FUND_HISTORY_RETENTION_MONTHS: number = 38;
export const FUND_HISTORY_IDLE_DAYS: number = 90;

export type FundQuotePointRow = Selectable<FundQuotePoints>;
export type FundCoverageRow = Selectable<FundQuoteCoverage>;
export type FundCoverageWrite = Pick<Updateable<FundQuoteCoverage>, 'coveredFrom' | 'coveredTo' | 'readAt' | 'updatedAt'>;

export interface FundQuotePoint {
    readonly date: string;
    readonly quota: string;
}

export interface FundCoverage {
    readonly coveredFrom: string;
    readonly coveredTo: string;
}

export interface FundHistory {
    readonly points: readonly FundQuotePoint[];
    readonly complete: boolean;
    readonly deferred: boolean;
}

export type AssetPeriodCloseRow = AssetPeriodCloses;

export interface StoredPeriodClose {
    readonly assetId: string;
    readonly periodEnd: string;
    readonly price: string | null;
    readonly adjustedPrice: string | null;
    readonly currency: string;
    readonly priceDate: string | null;
    readonly source: string;
    readonly missed: boolean;
}

export interface PeriodCloseWrite {
    readonly assetId: string;
    readonly periodKind: string;
    readonly periodEnd: string;
    readonly price: string | null;
    readonly adjustedPrice: string | null;
    readonly currency: string;
    readonly priceDate: string | null;
    readonly source: string;
    readonly missed: boolean;
}

export type MarketDataDatabase = Pick<
    DB,
    | 'AssetQuotes'
    | 'ExchangeRates'
    | 'MarketIndexPoints'
    | 'QuoteFetchFailures'
    | 'ProviderUsage'
    | 'FundQuotePoints'
    | 'FundQuoteCoverage'
    | 'AssetPeriodCloses'
>;

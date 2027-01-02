import { z } from 'zod';
import { BALANCE_GROUPS, BALANCE_SOURCES, REPLACED_KINDS } from '../../investment-balances/services/investment-balances.service';
import { REPLACED_BY_REASONS, UNIFIED_ITEM_KINDS, UNIFIED_VALUE_SOURCES } from '../domain/unified-portfolio.types';

const minorSchema = (description: string): z.ZodNumber => z.number().int().describe(description);

const institutionLogoUrl = z.string().nullable().describe('API-relative path to the official bank logo, null when unavailable');

const fgcGroupSchema = z.object({
    holderUserId: z.string().uuid().nullable().describe('Holder id, or null for the whole account as a separate holder'),
    groupId: z.string().describe('Financial group id'),
    groupName: z.string().describe('Financial group name'),
    displayName: z.string().describe('Bank name for one bank or financial group name for multiple banks'),
    institutionLogoUrl,
    totalMinor: minorSchema('Sum of eligible holdings of this holder and group in BRL cents'),
    state: z.enum(['above', 'near', 'none']).describe('Above includes the limit, near starts at nearFromMinor, none means no warning'),
    itemIds: z.array(z.string().uuid()).describe('Counted portfolio items contributing to this total')
});

const fgcSchema = z.object({
    limitPerGroupMinor: minorSchema('FGC limit per holder and financial group in BRL cents'),
    nearFromMinor: minorSchema('Inclusive lower bound for the near warning in BRL cents'),
    groups: z.array(fgcGroupSchema).describe('One entry per holder and eligible financial group, largest total first')
});

export const unifiedReplacedTargetSchema = z
    .object({
        kind: z.enum(REPLACED_KINDS).describe('Kind of holding replaced by this balance'),
        id: z.string().uuid().describe('Identifier of the replaced position or fixed income title')
    })
    .describe('Reference to the position or fixed income title replaced by this balance');

export const unifiedPortfolioItemSchema = z.object({
    kind: z.enum(UNIFIED_ITEM_KINDS).describe('Source kind of the counted item: position, fixed_income or balance'),
    id: z.string().uuid().describe('Position id, fixed income title id or investment balance id'),
    group: z.enum(BALANCE_GROUPS).describe('Investment group this item belongs to'),
    name: z.string().nullable().describe('Display name of the asset, title or balance'),
    symbol: z.string().nullable().describe('Ticker symbol for positions or balances replacing a position'),
    institutionLogoUrl,
    bank: z.string().nullable().describe('Bank or issuer name when known'),
    product: z.string().nullable().describe('Product or fixed income title kind when known'),
    assetId: z.string().uuid().nullable().describe('Catalog asset id for positions or balances replacing a position'),
    classId: z.string().uuid().nullable().describe('Portfolio asset class id for holdings or balances replacing a holding'),
    market: z.string().nullable().describe('Catalog market when applicable: B3, US, CRYPTO, TESOURO or CVM'),
    quantity: z.string().nullable().describe('Decimal quantity held for positions; null for titles and balances'),
    unitPrice: z.string().nullable().describe('Unit price used for positions; null for titles and balances'),
    priceCurrency: z.string().nullable().describe('Currency of unitPrice for positions; null otherwise'),
    nativeValueMinor: minorSchema('Value in minor units of nativeCurrency'),
    nativeCurrency: z.string().describe('Original currency of the investment, e.g. BRL or USD'),
    valueMinor: minorSchema('Value counted in the unified portfolio total, in BRL cents'),
    valueDate: z.string().nullable().describe('Date of the quote, manual price, curve valuation or informed balance (YYYY-MM-DD)'),
    valueSource: z
        .enum(UNIFIED_VALUE_SOURCES)
        .describe('How the value was obtained: daily quote, manual_price, fixed income curve or informed balance'),
    balanceSource: z
        .enum(BALANCE_SOURCES)
        .nullable()
        .describe('Origin of an investment balance (manual, contribution, text, image); null for positions and titles'),
    isGroupTotal: z.boolean().describe('True when this balance is a group total replacing all items of the group'),
    uncertain: z.boolean().describe('True when this balance still awaits confirmation'),
    missingQuote: z.boolean().describe('True when a position has no quote and no manual price'),
    stale: z.boolean().describe('True when a position quote or manual price is past its freshness window'),
    missingRate: z.boolean().describe('True when a non-BRL holding could not be converted for lack of USD PTAX rate'),
    estimated: z.boolean().describe('True when a fixed income title valuation uses projected index days'),
    matured: z.boolean().describe('True when a fixed income title has matured'),
    indexDataMissing: z.boolean().describe('True when index series data does not yet cover a fixed income title'),
    replaces: unifiedReplacedTargetSchema.nullable().describe('Holding replaced by this balance, or null')
});

export const unifiedReplacedItemSchema = z.object({
    kind: z.enum(REPLACED_KINDS).describe('Kind of superseded holding: position or fixed_income'),
    id: z.string().uuid().describe('Identifier of the superseded position or fixed income title'),
    name: z.string().describe('Name of the superseded position or fixed income title'),
    symbol: z.string().nullable().describe('Ticker symbol when the superseded item is a position'),
    valueMinor: minorSchema(
        'Value in BRL cents that the superseded holding would contribute if active, or null when a quote or exchange rate is missing'
    ).nullable(),
    valueDate: z.string().nullable().describe('Valuation date of the superseded holding (YYYY-MM-DD)'),
    missingQuote: z.boolean().describe('True when the superseded position has no quote or manual price'),
    missingRate: z.boolean().describe('True when the superseded non-BRL holding cannot be converted for lack of USD exchange rate'),
    replacedBy: z
        .enum(REPLACED_BY_REASONS)
        .describe('Whether the holding was replaced by a per-item override balance (item_balance) or by a group total (group_total)'),
    replacedByBalanceId: z.string().uuid().describe('Balance id that supersedes this holding in the sum')
});

export const unifiedGroupSummarySchema = z.object({
    group: z.enum(BALANCE_GROUPS).describe('Investment group'),
    valueMinor: minorSchema('Sum of all counted items in this group, in BRL cents'),
    shareBps: z.number().int().describe('Share of this group in totalMinor, in basis points; all five groups sum to 10000 when total > 0'),
    hasGroupTotal: z.boolean().describe('True when an active group-total balance governs this group'),
    items: z.array(unifiedPortfolioItemSchema).describe('Active items counted in this group, ordered by valueMinor descending'),
    replacedItems: z
        .array(unifiedReplacedItemSchema)
        .describe('Positions and fixed income titles in this group suppressed from the sum by an override balance or group total')
});

export const unifiedPortfolioResponseSchema = z.object({
    fgc: fgcSchema.describe('FGC exposure of active holdings and balances, excluding superseded and uncertain items'),
    currency: z.literal('BRL').describe('Every counted value in the unified portfolio is expressed in BRL cents'),
    asOf: z.string().describe('Reference date of the calculation (YYYY-MM-DD, Brazil time zone)'),
    empty: z.boolean().describe('True when there are no active counted items in any group'),
    totalMinor: minorSchema('Total unified portfolio value across all five groups, in BRL cents'),
    usdRate: z
        .object({
            brlPerUnit: z.string().describe('Reais per US dollar, decimal string'),
            date: z.string().describe('Date of the exchange rate (YYYY-MM-DD)'),
            source: z.string().describe('Source of the exchange rate')
        })
        .nullable()
        .describe('Latest USD PTAX rate on or before today; null when none is stored'),
    groups: z.array(unifiedGroupSummarySchema).describe('All five investment groups in canonical order'),
    quality: z.object({
        missingQuotes: z.number().int().describe('Counted positions without quote or manual price'),
        staleQuotes: z.number().int().describe('Counted positions with an old quote or manual price'),
        missingRates: z.number().int().describe('Counted non-BRL holdings without USD exchange rate'),
        estimatedFixedIncome: z.number().int().describe('Counted fixed income titles valued with projected index days'),
        indexDataMissing: z.number().int().describe('Counted fixed income titles whose index series do not cover the period'),
        uncertainBalances: z.number().int().describe('Counted balances marked as uncertain')
    })
});

export type UnifiedPortfolioResponse = z.infer<typeof unifiedPortfolioResponseSchema>;

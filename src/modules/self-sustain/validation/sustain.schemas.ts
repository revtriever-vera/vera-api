import { z } from 'zod';
import { INCOME_STATES } from '../domain/sustain-income.types';
import { SUSTAIN_STATES } from '../domain/sustain.types';
import { sustainProjectionSchema } from './sustain-projection.schemas';

const minor = (description: string): z.ZodNumber => z.number().int().describe(description);
const month = z.string().describe('Month, YYYY-MM');

export const sustainStateSchema = z
    .enum([
        SUSTAIN_STATES.unsupportedCurrency,
        SUSTAIN_STATES.needsSpendingModule,
        SUSTAIN_STATES.needsPortfolioModule,
        SUSTAIN_STATES.needsPortfolioData,
        SUSTAIN_STATES.needsSpendingData,
        SUSTAIN_STATES.needsClosedMonth,
        SUSTAIN_STATES.ready
    ])
    .describe(
        'First condition that holds, in this order: unsupported_currency (portfolio base currency is not BRL; every block is null), ' +
            'needs_spending_module (spending module off), needs_portfolio_module (investments module off), needs_portfolio_data ' +
            '(no holding), needs_spending_data (no transaction, only months older than the 3-month window, or no expense in the closed ' +
            'months), needs_closed_month (only the current month has transactions), ready. coverage is filled only when ready'
    );

export const sustainPortfolioSchema = z
    .object({
        totalMinor: minor(
            'Net worth used, in BRL minor units: every holder, every holding, emergency reserve and goal money included; ' +
                'the same total as GET /portfolio/overview. Holdings without a quote count as zero. 0 when the portfolio is empty'
        ),
        asOf: z.string().describe('Reference date of the portfolio value, YYYY-MM-DD'),
        missingQuotes: z.number().int().describe('Holdings without a quote, left out of the total (counted as zero)'),
        hasSample: z.boolean().describe('True when the portfolio has example (onboarding sample) holdings')
    })
    .describe('Portfolio side; null when the investments module is off or the currency is unsupported');

export const sustainSpendingSchema = z
    .object({
        averageMinor: z
            .number()
            .int()
            .nullable()
            .describe('Monthly average expense (same as the emergency reserve in Goals), in BRL minor units; null without a closed month'),
        fixedAverageMinor: z
            .number()
            .int()
            .nullable()
            .describe(
                'Monthly average of the expense categories marked as fixed, same window, in BRL minor units; null without a closed month'
            ),
        months: z.array(month).describe('Closed months used in both averages (up to the last 3 with transactions), oldest first'),
        hasSample: z.boolean().describe('True when the spending side has example (onboarding sample) accounts'),
        availableOn: z
            .string()
            .nullable()
            .describe(
                'When only the current month has transactions: the first day of the next month (YYYY-MM-DD, account time zone), ' +
                    'when the first month closes and the average appears; null otherwise'
            )
    })
    .describe('Spending side; null when the spending module is off or the currency is unsupported');

const nullableMinor = (description: string): z.ZodNullable<z.ZodNumber> => z.number().int().nullable().describe(description);

export const sustainIncomeSchema = z
    .object({
        state: z
            .enum([INCOME_STATES.ready, INCOME_STATES.shortHistory, INCOME_STATES.noHistory])
            .describe(
                'ready (6 to 12 closed months of history), short_history (1 to 5: only totalMinor, no average nor share), ' +
                    'no_history (no closed month since the first imported operation or recorded income)'
            ),
        months: z
            .number()
            .int()
            .describe(
                'Closed months counted, up to 12, from the first month with any imported operation or recorded income (account time zone)'
            ),
        fromMonth: month.nullable().describe('First month of the window; null in no_history'),
        toMonth: month.nullable().describe('Last closed month of the window; null in no_history'),
        totalMinor: nullableMinor(
            'Income received in the window, in BRL minor units. Per month, the imported income operations net of withheld tax; in a month ' +
                'without any, the income estimated from the position on the ex-date (gross). Same rule as the monthly review. Null in no_history'
        ),
        monthlyAverageMinor: nullableMinor('totalMinor ÷ months, rounded down; null unless state is ready'),
        fixedCoverageBps: z
            .number()
            .int()
            .nullable()
            .describe(
                'monthlyAverageMinor × 10000 ÷ spending.fixedAverageMinor, rounded down; null unless state is ready, without a fixed ' +
                    'expense average or with the spending module off'
            ),
        groceriesAverageMinor: nullableMinor(
            'Monthly average of the Groceries system category (same average as the month summary, same 3-month window as ' +
                'spending.months), in BRL minor units; null when it is zero, there is no closed month or the spending module is off'
        ),
        groceriesMonths: z
            .number()
            .int()
            .nullable()
            .describe('totalMinor ÷ groceriesAverageMinor, rounded down; null unless state is ready or without groceriesAverageMinor'),
        excludedCount: z.number().int().describe('Income entries in another currency without a BRL amount, left out of totalMinor'),
        sources: z
            .object({
                operations: z.number().int().describe('Months whose income came from imported operations'),
                ledger: z.number().int().describe('Months whose income was estimated from the position on the ex-date')
            })
            .describe('Months with income, by source; a month without any income counts in neither')
    })
    .describe('Income actually received in the last closed months; null when the investments module is off or the currency is unsupported');

export const sustainResponseSchema = z.object({
    state: sustainStateSchema,
    rateBps: z.number().int().describe('Annual withdrawal rate used, in basis points (400 = 4% a year)'),
    currency: z.literal('BRL').describe('Currency of every amount'),
    portfolio: sustainPortfolioSchema.nullable(),
    sustainable: z
        .object({
            monthlyMinor: minor(
                'Sustainable income per month = portfolio.totalMinor × rateBps ÷ 10000 ÷ 12, rounded down, in BRL minor units'
            )
        })
        .nullable()
        .describe('Income the portfolio sustains per month; null when the investments module is off or the portfolio is empty'),
    spending: sustainSpendingSchema.nullable(),
    coverage: z
        .object({
            totalBps: z
                .number()
                .int()
                .describe(
                    'sustainable.monthlyMinor × 10000 ÷ spending.averageMinor, rounded down; above 10000 when it covers more than 100%'
                ),
            fixedBps: z
                .number()
                .int()
                .nullable()
                .describe(
                    'sustainable.monthlyMinor × 10000 ÷ spending.fixedAverageMinor, rounded down; null when there is no fixed expense'
                )
        })
        .nullable()
        .describe('Share of the expenses the portfolio sustains; filled only when state is ready'),
    target: z
        .object({
            totalMinor: minor(
                'Net worth whose sustainable income pays the average expense = spending.averageMinor × 12 × 10000 ÷ rateBps, rounded up'
            ),
            remainingMinor: z
                .number()
                .int()
                .nullable()
                .describe('target.totalMinor − portfolio.totalMinor, never negative; null when the investments module is off')
        })
        .nullable()
        .describe('Net worth that covers 100% of the average expense; null without a usable spending average'),
    income: sustainIncomeSchema.nullable(),
    projection: sustainProjectionSchema
});

export type SustainResponse = z.infer<typeof sustainResponseSchema>;

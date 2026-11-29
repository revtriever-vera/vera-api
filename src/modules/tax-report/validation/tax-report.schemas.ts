import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { holderQuerySchema } from '../../../shared/holder/holder-filter';

const MIN_YEAR: number = 2000;
const MAX_YEAR: number = 2100;

const isoDate = (description: string): z.ZodString => z.string().describe(description);
const minor = (description: string): z.ZodNullable<z.ZodNumber> => z.number().int().nullable().describe(description);

export const taxReportQuerySchema = z.object({
    year: z.coerce
        .number()
        .int()
        .min(MIN_YEAR)
        .max(MAX_YEAR)
        .describe(
            'Calendar year of the report. Accepted from the year of the first operation of the account to the current year ' +
                '(only the current year when the account has no operation); outside that range the answer is 400 tax_report.year_out_of_range'
        ),
    holder: holderQuerySchema
});

const datedHoldingSchema = z.object({
    date: isoDate('Date of the holding, YYYY-MM-DD: 31/12 of the year, or today for the current year'),
    quantity: z.string().describe('Quantity held at the end of that date, rebuilt from the operations traded up to it; "0" when none'),
    costMinor: minor(
        'Acquisition cost at that date, quantity x average price in the minor unit of BRL (half up). ' +
            'null when a buy without price makes the cost unknown'
    )
});

const currentHoldingSchema = z.object({
    quantity: z.string().describe('Quantity of the current position'),
    costMinor: minor('Quantity x current average price in the minor unit of BRL; null when the average price is unknown')
});

const taxReportAssetSchema = z.object({
    assetId: z.string().uuid().describe('Catalog asset id'),
    symbol: z.string().describe('Ticker on B3'),
    name: z.string().describe('Name of the asset in the catalog'),
    kind: z.enum(['stock', 'fii', 'etf', 'bdr']).describe('Kind of the asset'),
    previous: datedHoldingSchema
        .nullable()
        .describe('Holding at 31/12 of the year before; null when there is no history (no_history) or a sell exceeds the balance'),
    current: datedHoldingSchema
        .nullable()
        .describe('Holding at 31/12 of the year, or today when the year is not over; null in the same cases as previous'),
    today: currentHoldingSchema.nullable().describe('The current position, as stored; null when the asset is no longer held'),
    status: z
        .enum(['verified', 'incomplete_history', 'no_history'])
        .describe(
            'verified: the operations rebuild the current position (quantity, and average price to the cent) and every cost is known; ' +
                'incomplete_history: they do not, see reason; no_history: the position has no operation'
        ),
    reason: z
        .enum(['sell_exceeds_position', 'position_mismatch', 'unknown_cost'])
        .nullable()
        .describe(
            'Why the status is incomplete_history: a sell larger than the balance, the rebuilt position differs from the current one, ' +
                'or a buy without price leaves the cost unknown. null otherwise'
        ),
    operationsCount: z.number().int().describe('Position operations (buy, sell, split, reverse split, bonus) traded up to current.date'),
    firstTradeDate: z.string().nullable().describe('Trade date of the first of those operations, YYYY-MM-DD; null without operations'),
    lastTradeDate: z.string().nullable().describe('Trade date of the last of those operations, YYYY-MM-DD; null without operations')
});

const taxReportHolderSchema = z.object({
    holderUserId: z.string().uuid().nullable().describe('Person who holds the assets; null for the whole account ("Conta toda")'),
    assets: z.array(taxReportAssetSchema).describe('Stocks, FIIs, ETFs and BDRs of B3 in BRL, ordered by symbol')
});

export const taxReportResponseSchema = z.object({
    year: z.number().int().describe('Calendar year of the report'),
    partial: z.boolean().describe('True when the year is the current one and is not over yet'),
    holders: z.array(taxReportHolderSchema).describe('One entry per holder with assets, the whole account first')
});

export type TaxReportResponse = z.infer<typeof taxReportResponseSchema>;

export class TaxReportQueryDto extends createZodDto(taxReportQuerySchema) {}

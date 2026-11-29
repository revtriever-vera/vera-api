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
        .enum(['sell_exceeds_position', 'position_mismatch', 'unknown_cost', 'bonus_cost'])
        .nullable()
        .describe(
            'Why the status is incomplete_history: a sell larger than the balance, the rebuilt position differs from the current one, ' +
                'a buy without price leaves the cost unknown, or a bonus without the value the company attributed per share ' +
                '(bonus_cost: the cost comes from the income statement or the company notice). null otherwise'
        ),
    operationsCount: z.number().int().describe('Position operations (buy, sell, split, reverse split, bonus) traded up to current.date'),
    firstTradeDate: z.string().nullable().describe('Trade date of the first of those operations, YYYY-MM-DD; null without operations'),
    lastTradeDate: z.string().nullable().describe('Trade date of the last of those operations, YYYY-MM-DD; null without operations'),
    group: z
        .string()
        .nullable()
        .describe(
            'Group of the asset in the Bens e Direitos sheet, two digits: 03 stock, 07 FII and ETF, 04 BDR. ' +
                'null for an ETF whose class Vera does not know'
        ),
    code: z
        .string()
        .nullable()
        .describe(
            'Code of the asset in the Bens e Direitos sheet, two digits: 01 stock, 03 FII, 04 BDR, 06 variable income ETF, ' +
                '08 fixed income ETF. null when group is null'
        ),
    issuerCnpj: z
        .string()
        .regex(/^\d{14}$/)
        .nullable()
        .describe(
            'CNPJ of the issuer (company, FII or ETF), 14 digits without punctuation; null when Vera does not know it (always for BDR)'
        ),
    description: z
        .string()
        .nullable()
        .describe(
            'Text for the Discriminação field of the return, in Portuguese as the Receita program expects, built from the holding at ' +
                'current.date: quantity, name, symbol, CNPJ when known and average cost per unit when known; "Posição encerrada em <year>." ' +
                'when the quantity is zero and the asset was held at previous.date. null when current is null, or when the asset was ' +
                'bought and sold inside the year'
        )
});

const fromStatementSchema = z.object({
    label: z.string().describe('Name of the holding as stored in Vera'),
    institution: z.string().nullable().describe('Name of the issuer of a fixed income title, when Vera knows it; null otherwise'),
    reason: z
        .enum(['fixed_income', 'treasury', 'fund', 'crypto', 'foreign'])
        .describe('Why this report gives no number for it: fixed income title, Tesouro Direto, investment fund, crypto or foreign asset')
});

const incomePayerSchema = z.object({
    assetId: z.string().uuid().describe('Catalog asset id of the payer'),
    symbol: z.string().describe('Ticker of the asset that paid'),
    name: z.string().describe('Name of the asset in the catalog'),
    issuerCnpj: z
        .string()
        .regex(/^\d{14}$/)
        .nullable()
        .describe(
            'CNPJ of the paying source, 14 digits without punctuation, from the same source as the asset; null when Vera does not know it'
        ),
    amountMinor: z
        .number()
        .int()
        .describe(
            'Sum of what was credited in the calendar year, by credit date, in the minor unit of BRL, as it came in the statement ' +
                '(the B3 "Valor da Operação"). Vera never derives a gross amount from a net one'
        ),
    withholdingLikely: z
        .boolean()
        .describe(
            'True from the 2026 calendar year on when the dividends of this payer to this holder sum more than R$ 50.000,00 in a month ' +
                '(Lei 15.270/2025: 10% may have been withheld; use the statement of the company). Vera never applies the withholding'
        )
});

const incomeGroupSchema = z.object({
    sheet: z
        .enum(['exempt', 'exclusive', 'review'])
        .describe(
            'Sheet of the return: exempt (Rendimentos Isentos e Não Tributáveis), exclusive (Tributação Exclusiva/Definitiva), ' +
                'review (no sheet Vera can state; check the statement)'
        ),
    code: z
        .string()
        .nullable()
        .describe('Code of the line in that sheet, two digits: 09 stock dividends, 10 JCP, 99 FII income. null for review'),
    reason: z
        .enum(['bdr_income', 'etf_income', 'stock_other_income', 'fii_other_income', 'interest_or_staking', 'outside_b3'])
        .nullable()
        .describe(
            'Why the group is review: BDR income, ETF income, a stock income that is neither dividend nor JCP, a FII income that is ' +
                'not "rendimento", interest or staking, or an asset outside B3. null outside review'
        ),
    label: z
        .string()
        .describe(
            'Name of the line in the return, in Portuguese as the Receita program shows it (for review, the reason to check the ' +
                'statement). The JCP line says the amount is as credited on B3'
        ),
    payers: z.array(incomePayerSchema).describe('One entry per paying asset, ordered by symbol')
});

const holderIncomeSchema = z.object({
    source: z
        .enum(['statement', 'none'])
        .describe('statement: Vera has income credited in the year for this holder; none: it has none, and groups is empty'),
    groups: z
        .array(incomeGroupSchema)
        .describe('Income credited in the year, by sheet and code: 09, 10, 99, then the review groups. Estimated income is never used')
});

const saleMonthSchema = z.object({
    month: z.string().describe('Month of the trade date of the sales, YYYY-MM'),
    stocksSoldMinor: z
        .number()
        .int()
        .describe(
            'Gross value of the stock sales traded in the month, in the minor unit of BRL. Only what Vera knows: a sale without value ' +
                'is left out and unknownAmount is true'
        ),
    otherSoldMinor: z
        .number()
        .int()
        .describe('Gross value of the FII, ETF and BDR sales traded in the month, in the minor unit of BRL, on the same terms'),
    review: z
        .boolean()
        .describe(
            'True when the month asks the person to check whether tax is due (Vera never computes it): stocksSoldMinor above ' +
                'R$ 20.000,00 (Lei 11.033/2004, art. 3º, I; exactly R$ 20.000,00 does not count), any FII, ETF or BDR sale, ' +
                'or a sale without value'
        ),
    unknownAmount: z
        .boolean()
        .describe('True when a sale of the month has neither gross value nor price, so the totals are a floor and review is true')
});

const taxReportHolderSchema = z.object({
    holderUserId: z.string().uuid().nullable().describe('Person who holds the assets; null for the whole account ("Conta toda")'),
    assets: z.array(taxReportAssetSchema).describe('Stocks, FIIs, ETFs and BDRs of B3 in BRL, ordered by symbol'),
    fromStatements: z
        .array(fromStatementSchema)
        .describe(
            'What the holder has today and this report does not inform, to fetch from the statements of the bank or broker: ' +
                'fixed income titles, Tesouro, funds, crypto and foreign assets, without any amount. Example data is never included'
        ),
    income: holderIncomeSchema.describe('What the holder received in the year, summed by paying source and split by sheet of the return'),
    saleMonths: z
        .array(saleMonthSchema)
        .describe(
            'Months of the year with a sale of a stock, FII, ETF or BDR of B3 by this holder, in order; empty without sales. ' +
                'No gain, loss, tax or rate is ever reported'
        )
});

const codesFromSchema = z.object({
    exercise: z.number().int().describe('Exercise (year of the return) in which the group and code table was checked'),
    checkedOn: isoDate('Date the table was checked, YYYY-MM-DD'),
    declarationExercise: z
        .number()
        .int()
        .describe('Exercise of the return for the year asked (year + 1); when it differs from exercise, the codes were not checked for it')
});

export const taxReportResponseSchema = z.object({
    year: z.number().int().describe('Calendar year of the report'),
    partial: z.boolean().describe('True when the year is the current one and is not over yet'),
    minYear: z
        .number()
        .int()
        .describe(
            'First year the report accepts for this account: the year of its first operation, whatever the holder filter, ' +
                'or the current year when it has none'
        ),
    maxYear: z.number().int().describe('Last year the report accepts: the current year in the time zone of the company'),
    codesFrom: codesFromSchema.describe('Where the group and code of each asset come from'),
    holders: z
        .array(taxReportHolderSchema)
        .describe('One entry per holder with assets, items to fetch from statements, income or sales in the year, the whole account first')
});

export type TaxReportResponse = z.infer<typeof taxReportResponseSchema>;

export class TaxReportQueryDto extends createZodDto(taxReportQuerySchema) {}

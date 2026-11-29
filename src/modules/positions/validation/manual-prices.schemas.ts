import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { DateUtil } from '../../../shared/utils/date.util';
import { manualPriceAgeInDays } from '../domain/manual-price-staleness';
import { MANUAL_PRICE_MAX_AGE_DAYS, MANUAL_PRICE_PATTERN } from '../domain/manual-prices.types';

const ISO_DATE_PATTERN: RegExp = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDate(value: string): boolean {
    return !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

function isWithinWindow(value: string): boolean {
    const age: number = manualPriceAgeInDays(value, DateUtil.todayInBrazil());
    return age >= 0 && age <= MANUAL_PRICE_MAX_AGE_DAYS;
}

export const manualPriceDateSchema = z
    .string()
    .regex(ISO_DATE_PATTERN)
    .refine(isCalendarDate, { message: 'not a calendar date' })
    .refine(isWithinWindow, { message: 'the date must be today or in the last 365 days (Brazil time zone)' })
    .describe('Date of the price (YYYY-MM-DD): today or up to 365 days back, Brazil time zone; a future date is refused');

export const saveManualPriceSchema = z
    .object({
        price: z
            .string()
            .regex(MANUAL_PRICE_PATTERN)
            .refine((value: string): boolean => Number(value) > 0, { message: 'the price must be greater than zero' })
            .describe('Unit price, decimal string greater than zero, up to 16 integer and 10 fractional digits, no sign or exponent'),
        currency: z
            .enum(['BRL', 'USD'])
            .describe('Currency of the price: the currency of the asset, or BRL for an asset in USD (converted by the PTAX of the date)'),
        priceDate: manualPriceDateSchema
    })
    .strict();

export const manualPriceAssetParamsSchema = z.object({
    assetId: z.string().uuid().describe('Catalog asset id')
});

export const manualPriceViewSchema = z.object({
    assetId: z.string().uuid().describe('Catalog asset id'),
    price: z.string().describe('Unit price stored, decimal string in the currency of the asset'),
    currency: z.string().describe('Currency of the stored price: always the currency of the asset (BRL or USD)'),
    priceDate: z.string().describe('Date of the price (YYYY-MM-DD)'),
    stale: z.boolean().describe('The price is older than 30 days (US, B3) or 7 days (crypto)'),
    conversion: z
        .object({
            fromPrice: z.string().describe('Price as entered, decimal string in fromCurrency'),
            fromCurrency: z.string().describe('Currency the price was entered in (BRL)'),
            rate: z.string().describe('PTAX rate used: reais per unit of the asset currency, decimal string'),
            rateDate: z.string().describe('Date of the PTAX rate used (YYYY-MM-DD): the latest on or before priceDate')
        })
        .nullable()
        .describe('How a price entered in BRL was converted to the currency of the asset; null when entered in the asset currency'),
    updatedAt: z.string().datetime().describe('Last change instant, ISO 8601')
});

export const manualPriceListSchema = z.object({
    data: z.array(manualPriceViewSchema).describe('Prices entered by the account, most recently changed first')
});

export type SaveManualPriceBody = z.infer<typeof saveManualPriceSchema>;
export type ManualPriceViewResponse = z.infer<typeof manualPriceViewSchema>;
export type ManualPriceListResponse = z.infer<typeof manualPriceListSchema>;

export class SaveManualPriceDto extends createZodDto(saveManualPriceSchema) {}
export class ManualPriceAssetParamsDto extends createZodDto(manualPriceAssetParamsSchema) {}

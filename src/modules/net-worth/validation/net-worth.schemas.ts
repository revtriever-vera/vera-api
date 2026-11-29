import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { holderQuerySchema } from '../../../shared/holder/holder-filter';
import {
    DEFAULT_HISTORY_MONTHS,
    MAX_INSTALLMENTS_LEFT,
    MAX_ITEM_NAME_LENGTH,
    MAX_SUGGESTED_SERIES,
    MIN_INSTALLMENTS_LEFT,
    NET_WORTH_KIND_LIST,
    NET_WORTH_SIDES
} from '../domain/net-worth.types';

const DATE_PATTERN: RegExp = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDate(value: string): boolean {
    const parsed: Date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

const calendarDateSchema = z.string().regex(DATE_PATTERN).refine(isCalendarDate, 'not a calendar date');

const kindSchema = z
    .enum(NET_WORTH_KIND_LIST)
    .describe(
        'Type of the item. Assets: `fgts`, `pension_pgbl`, `pension_vgbl`, `real_estate`, `vehicle`, `other_asset`. ' +
            'Debts: `mortgage`, `vehicle_loan`, `personal_loan`, `card_installments`, `other_debt`. The side comes from the type'
    );

const sideSchema = z.nativeEnum(NET_WORTH_SIDES).describe('`asset` (what the person has) or `debt` (what the person owes), from the type');

const informedMinorSchema = z
    .number()
    .int()
    .min(Number.MIN_SAFE_INTEGER)
    .max(Number.MAX_SAFE_INTEGER)
    .describe('Value informed by the person, in BRL cents. Always positive, also for a debt; zero or negative answers 422');

const valueDateSchema = calendarDateSchema.describe(
    'Date of the value, YYYY-MM-DD. Defaults to today in the company time zone; a date after today answers 422'
);

const itemNameSchema = z
    .string()
    .trim()
    .min(1)
    .max(MAX_ITEM_NAME_LENGTH)
    .nullable()
    .describe('Optional name typed by the person, up to 60 characters; null shows the name of the type. Personal data');

const holderUserIdSchema = z
    .string()
    .uuid()
    .nullable()
    .describe('Holder of the item: id of an active person of the account; null is the whole account ("Conta toda")');

const endedOnSchema = calendarDateSchema
    .nullable()
    .describe(
        '"Não tenho mais": from this date on (inclusive) the item no longer counts and stays in the history. Null reopens it. ' +
            'A date after today answers 422'
    );

const installmentMinorSchema = z
    .number()
    .int()
    .positive()
    .max(Number.MAX_SAFE_INTEGER)
    .nullable()
    .describe(
        'Value of one installment of a debt, in BRL cents. Used to suggest the recurring series that pays it. Null clears it. ' +
            'An asset answers 422 (net_worth.installments_not_allowed)'
    );

const installmentsLeftSchema = z
    .number()
    .int()
    .min(MIN_INSTALLMENTS_LEFT)
    .max(MAX_INSTALLMENTS_LEFT)
    .nullable()
    .describe(
        'How many installments of the debt were left on the date of this value, 1 to 1200. With a linked series it makes the ' +
            'estimate; null or absent means unknown. An asset answers 422 (net_worth.installments_not_allowed)'
    );

const recurringSeriesIdSchema = z
    .string()
    .uuid()
    .nullable()
    .describe(
        'Recurring series ("Assinaturas e contas") that pays the debt; null unlinks. A suggested series becomes confirmed. ' +
            'A series of another company, dismissed, stopped or already linked to another debt answers 422 (net_worth.series_not_linkable, ' +
            'meta.reason); an asset or `card_installments` answers 422 (net_worth.installments_not_allowed)'
    );

export const createNetWorthItemSchema = z
    .object({
        kind: kindSchema,
        valueMinor: informedMinorSchema,
        valueDate: valueDateSchema.optional(),
        name: itemNameSchema.optional(),
        holderUserId: holderUserIdSchema.optional(),
        installmentMinor: installmentMinorSchema.optional(),
        installmentsLeft: installmentsLeftSchema.optional()
    })
    .strict();

export const addNetWorthValueSchema = z
    .object({
        valueMinor: informedMinorSchema,
        valueDate: valueDateSchema.optional(),
        installmentsLeft: installmentsLeftSchema.optional()
    })
    .strict();

export const updateNetWorthItemSchema = z
    .object({
        name: itemNameSchema.optional(),
        holderUserId: holderUserIdSchema.optional(),
        endedOn: endedOnSchema.optional(),
        installmentMinor: installmentMinorSchema.optional(),
        recurringSeriesId: recurringSeriesIdSchema.optional()
    })
    .strict();

export const netWorthItemIdParamsSchema = z.object({ id: z.string().uuid().describe('Net worth item id') });

export const netWorthQuerySchema = z.object({ holder: holderQuerySchema });

const suggestedSeriesSchema = z.object({
    id: z.string().uuid().describe('Recurring series id, to send as `recurringSeriesId`'),
    name: z.string().describe('Name of the series in "Assinaturas e contas"'),
    status: z.enum(['suggested', 'confirmed']).describe('`suggested` becomes `confirmed` when linked'),
    cadence: z
        .string()
        .describe('Cadence of the series: `weekly`, `biweekly`, `monthly`, `bimonthly`, `quarterly`, `semiannual` or `annual`'),
    typicalAmountMinor: z.number().int().describe('Typical charge of the series, positive, in BRL cents'),
    minAmountMinor: z.number().int().describe('Lowest charge kept in the series, in BRL cents'),
    maxAmountMinor: z.number().int().describe('Highest charge kept in the series, in BRL cents')
});

export const netWorthItemViewSchema = z.object({
    id: z.string().uuid(),
    kind: kindSchema,
    side: sideSchema,
    name: z.string().nullable().describe('Name typed by the person; null when none was given (the screen shows the type)'),
    valueMinor: z
        .number()
        .int()
        .describe(
            'The value that enters the totals, converted to the base currency (cents): `estimatedMinor` when `estimated` is true, ' +
                'the last informed value otherwise. It counts only while the item has not ended'
        ),
    nativeValueMinor: z.number().int().describe('Last informed value as typed, in BRL cents'),
    informedMinor: z.number().int().describe('Last informed value as typed, in BRL cents (the same as `nativeValueMinor`)'),
    estimatedMinor: z
        .number()
        .int()
        .nullable()
        .describe(
            'Estimated balance of a linked debt, in BRL cents: `informedMinor × installmentsLeftNow ÷ installmentsLeft`, rounded to the cent. ' +
                'Null without a linked series, without `installmentsLeft`, without a charge since the value, with a broken link or with ' +
                'the last value more than 365 days old'
        ),
    estimated: z
        .boolean()
        .describe(
            'True when `valueMinor` is the estimate; the screen then says "estimado". Exact on SAC, slightly below the real debt on Price'
        ),
    paidInstallmentsSince: z
        .number()
        .int()
        .describe(
            'Regular charges of the linked series dated after the last informed value; 0 without a link, with a broken link or with the ' +
                'last value more than 365 days old'
        ),
    installmentsLeft: z.number().int().nullable().describe('Installments left on the date of the last informed value, as informed'),
    installmentsLeftNow: z
        .number()
        .int()
        .nullable()
        .describe('`installmentsLeft − paidInstallmentsSince`, never below 0; null when `installmentsLeft` is null'),
    installmentMinor: z.number().int().nullable().describe('Value of one installment, in BRL cents, as informed; null for an asset'),
    recurringSeriesId: z.string().uuid().nullable().describe('Recurring series linked to the debt; null when none'),
    linkBroken: z
        .boolean()
        .describe('True when the linked series was stopped, dismissed or removed: there is no estimate and the informed value counts'),
    suggestedSeries: z
        .array(suggestedSeriesSchema)
        .max(MAX_SUGGESTED_SERIES)
        .describe(
            'Up to 3 suggested or confirmed recurring series whose value range holds `installmentMinor`, closest typical value first. ' +
                'Only for a debt that can be linked, has `installmentMinor`, has no linked series and is active, in an account with spending on'
        ),
    valueDate: z.string().describe('Date of the last informed value, YYYY-MM-DD'),
    stale: z
        .boolean()
        .describe(
            'True when the last value is older than 90 days (`fgts`, `pension_*` and every debt) or 365 days (`real_estate`, `vehicle`, ' +
                '`other_asset`). Always false for an ended item'
        ),
    endedOn: z.string().nullable().describe('Date from which the item no longer counts ("Não tenho mais"), YYYY-MM-DD; null while active'),
    holderUserId: z.string().uuid().nullable().describe('Holder of the item; null is the whole account')
});

const netWorthValueSchema = z.object({
    valueDate: z.string().describe('Date of the value, YYYY-MM-DD'),
    valueMinor: z.number().int().describe('Value as informed, in BRL cents'),
    installmentsLeft: z.number().int().nullable().describe('Installments left on that date, as informed; null when not informed')
});

export const netWorthItemDetailSchema = netWorthItemViewSchema.extend({
    values: z.array(netWorthValueSchema).describe('Every informed value of the item, oldest first; one per date')
});

export const netWorthOverviewSchema = z.object({
    baseCurrency: z.string().describe('Base currency of the company; every `*Minor` total and `items[].valueMinor` are in it'),
    asOf: z.string().describe('Today in the company time zone, YYYY-MM-DD'),
    netMinor: z.number().int().describe('Net worth: `investments.valueMinor + assetsMinor - debtsMinor`'),
    assetsMinor: z.number().int().describe('Sum of the informed assets that count today (investments not included)'),
    debtsMinor: z.number().int().describe('Sum of the informed debts that count today, positive'),
    investments: z.object({
        included: z.boolean().describe('False when the investments module is off in the account; then the value is 0'),
        valueMinor: z
            .number()
            .int()
            .describe('Total of the portfolio, the same `totalMinor` of `GET /portfolio/overview` with the same holder'),
        missingQuotes: z.number().int().describe('Assets without a quote, left out of the portfolio total')
    }),
    missingRate: z
        .boolean()
        .describe('True when the base currency is not BRL and there is no dollar rate: the items then count as 0 in the totals'),
    items: z
        .array(netWorthItemViewSchema)
        .describe('Informed items of the holder filter, active and ended, assets first in the order of the types')
});

export const netWorthHistoryQuerySchema = z.object({
    months: z.coerce
        .number()
        .int()
        .default(DEFAULT_HISTORY_MONTHS)
        .describe(
            'How many monthly points, counted back from the last month that opened before today: 1 to 36, default 12. Out of range answers 422'
        )
});

const netWorthChangeSchema = z.object({
    itemId: z.string().uuid().describe('Net worth item id'),
    kind: kindSchema,
    side: sideSchema,
    name: z.string().nullable().describe('Name typed by the person; null when none was given (the screen shows the type)'),
    valueMinor: z
        .number()
        .int()
        .describe(
            'In `added`, the value of the item at the point it started counting; in `ended`, the last value before it stopped. Base currency, cents'
        )
});

const historyChangesShape = {
    added: z.array(netWorthChangeSchema).describe('Items that started counting since the previous point ("entrou: Apartamento")'),
    ended: z.array(netWorthChangeSchema).describe('Items that stopped counting since the previous point ("saiu: Carro")')
};

const missingRateSchema = z
    .boolean()
    .describe('True when the base currency is not BRL and there is no dollar rate up to that date: the items then count as 0');

export const netWorthHistoryPointSchema = z.object({
    month: z.string().describe('Month of the point, YYYY-MM. The point is the opening of the month (day 1)'),
    investmentsMinor: z
        .number()
        .int()
        .nullable()
        .describe(
            'Portfolio total of the month, the same monthly `totalMinor` of `GET /portfolio/evolution`. Null when the month has no ' +
                'portfolio snapshot or the snapshot is in another currency (a gap, never zero); 0 when the account never had investments'
        ),
    investmentsEstimated: z
        .boolean()
        .describe(
            'True when part of `investmentsMinor` comes from an estimated price or an asset without a quote; the screen says "estimado"'
        ),
    assetsMinor: z.number().int().describe('Sum of the informed assets that count on day 1 of the month (investments not included)'),
    debtsMinor: z.number().int().describe('Sum of the informed debts that count on day 1 of the month, positive'),
    netMinor: z.number().int().nullable().describe('`investmentsMinor + assetsMinor - debtsMinor`; null when `investmentsMinor` is null'),
    missingRate: missingRateSchema,
    ...historyChangesShape
});

export const netWorthHistoryCurrentSchema = z.object({
    asOf: z.string().describe('Today in the company time zone, YYYY-MM-DD'),
    investmentsMinor: z.number().int().describe('The same `investments.valueMinor` of `GET /net-worth` (whole account)'),
    investmentsEstimated: z.boolean().describe('True when part of the portfolio total today has an estimated price or no quote'),
    assetsMinor: z.number().int().describe('The same `assetsMinor` of `GET /net-worth` (whole account)'),
    debtsMinor: z.number().int().describe('The same `debtsMinor` of `GET /net-worth` (whole account)'),
    netMinor: z.number().int().describe('The same `netMinor` of `GET /net-worth` (whole account)'),
    missingRate: missingRateSchema,
    ...historyChangesShape
});

export const netWorthHistorySchema = z.object({
    baseCurrency: z.string().describe('Base currency of the company; every `*Minor` is in it'),
    points: z
        .array(netWorthHistoryPointSchema)
        .describe(
            'One point per month, oldest first, from the first month in which something counts; empty when nothing counted before today. ' +
                'Today is not repeated here'
        ),
    current: netWorthHistoryCurrentSchema.describe('Today, after the last monthly point; `added` and `ended` are relative to it')
});

export class CreateNetWorthItemDto extends createZodDto(createNetWorthItemSchema) {}
export class AddNetWorthValueDto extends createZodDto(addNetWorthValueSchema) {}
export class UpdateNetWorthItemDto extends createZodDto(updateNetWorthItemSchema) {}
export class NetWorthItemIdParamsDto extends createZodDto(netWorthItemIdParamsSchema) {}
export class NetWorthQueryDto extends createZodDto(netWorthQuerySchema) {}
export class NetWorthHistoryQueryDto extends createZodDto(netWorthHistoryQuerySchema) {}

export type NetWorthItemView = z.infer<typeof netWorthItemViewSchema>;
export type NetWorthItemDetail = z.infer<typeof netWorthItemDetailSchema>;
export type NetWorthOverview = z.infer<typeof netWorthOverviewSchema>;
export type NetWorthHistory = z.infer<typeof netWorthHistorySchema>;
export type NetWorthHistoryCurrent = z.infer<typeof netWorthHistoryCurrentSchema>;

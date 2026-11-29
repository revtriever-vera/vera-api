import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { holderQuerySchema } from '../../../shared/holder/holder-filter';
import { MAX_ITEM_NAME_LENGTH, NET_WORTH_KIND_LIST, NET_WORTH_SIDES } from '../domain/net-worth.types';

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

export const createNetWorthItemSchema = z
    .object({
        kind: kindSchema,
        valueMinor: informedMinorSchema,
        valueDate: valueDateSchema.optional(),
        name: itemNameSchema.optional(),
        holderUserId: holderUserIdSchema.optional()
    })
    .strict();

export const addNetWorthValueSchema = z
    .object({
        valueMinor: informedMinorSchema,
        valueDate: valueDateSchema.optional()
    })
    .strict();

export const updateNetWorthItemSchema = z
    .object({
        name: itemNameSchema.optional(),
        holderUserId: holderUserIdSchema.optional(),
        endedOn: endedOnSchema.optional()
    })
    .strict();

export const netWorthItemIdParamsSchema = z.object({ id: z.string().uuid().describe('Net worth item id') });

export const netWorthQuerySchema = z.object({ holder: holderQuerySchema });

export const netWorthItemViewSchema = z.object({
    id: z.string().uuid(),
    kind: kindSchema,
    side: sideSchema,
    name: z.string().nullable().describe('Name typed by the person; null when none was given (the screen shows the type)'),
    valueMinor: z
        .number()
        .int()
        .describe('Last informed value, converted to the base currency (cents). It counts in the totals only while the item has not ended'),
    nativeValueMinor: z.number().int().describe('Last informed value as typed, in BRL cents'),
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
    valueMinor: z.number().int().describe('Value as informed, in BRL cents')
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

export class CreateNetWorthItemDto extends createZodDto(createNetWorthItemSchema) {}
export class AddNetWorthValueDto extends createZodDto(addNetWorthValueSchema) {}
export class UpdateNetWorthItemDto extends createZodDto(updateNetWorthItemSchema) {}
export class NetWorthItemIdParamsDto extends createZodDto(netWorthItemIdParamsSchema) {}
export class NetWorthQueryDto extends createZodDto(netWorthQuerySchema) {}

export type NetWorthItemView = z.infer<typeof netWorthItemViewSchema>;
export type NetWorthItemDetail = z.infer<typeof netWorthItemDetailSchema>;
export type NetWorthOverview = z.infer<typeof netWorthOverviewSchema>;

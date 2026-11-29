import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { EVOLUTION_POINT_KINDS, EVOLUTION_STATUSES } from '../domain/evolution.types';

const MONTH: RegExp = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE: RegExp = /^\d{4}-\d{2}-\d{2}$/;

const minor = (description: string): z.ZodNumber => z.number().int().describe(description);
const bps = (description: string): z.ZodNumber => z.number().int().describe(description);
const classIdSchema = z.string().uuid().nullable().describe('Asset class id (the class of today); null for holdings without class');

export const evolutionQueryFieldsSchema = z.object({
    from: z.string().regex(MONTH).optional().describe('First month of the window, YYYY-MM. Absent: since the first month with history'),
    to: z
        .string()
        .regex(MONTH)
        .optional()
        .describe('Last month of the window, YYYY-MM. Absent or the current month: the series ends with the point of today')
});

export const evolutionQuerySchema = evolutionQueryFieldsSchema.refine(
    (query) => query.from === undefined || query.to === undefined || query.from <= query.to,
    {
        message: 'from must not be after to',
        path: ['from']
    }
);

export class EvolutionQueryDto extends createZodDto(evolutionQuerySchema) {}

export type EvolutionQuery = z.infer<typeof evolutionQuerySchema>;

const classValueSchema = z.object({
    classId: classIdSchema,
    valueMinor: minor('Value of the class at the point, minor units of the base currency'),
    shareBps: bps('Share of the class in the total of the point, basis points; the shares add up to 10000 when the total is positive')
});

const classContributionSchema = z.object({
    classId: classIdSchema,
    contributionMinor: minor('Net contribution to the class (buys minus sells, fixed income applied), minor units of the base currency')
});

const pointSchema = z.object({
    kind: z
        .nativeEnum(EVOLUTION_POINT_KINDS)
        .describe('`month`: the monthly photo (the portfolio at the opening of the month); `today`: the value of the overview now'),
    month: z.string().regex(MONTH).nullable().describe('Key of the monthly photo, YYYY-MM; null for the point of today'),
    date: z.string().regex(DATE).describe('Date the value refers to: the last day of the previous month for a photo, today for `today`'),
    totalMinor: minor('Net worth at the point, minor units of the base currency. The point of today equals the overview total'),
    byClass: z.array(classValueSchema).describe('Value of every class, in the order of `classes`; the values add up to totalMinor'),
    contributionMinor: minor(
        'Net contribution since the previous point of the whole series (the first point of the account starts at zero)'
    ),
    contributionByClass: z
        .array(classContributionSchema)
        .describe('Net contribution since the previous point, by class, in the order of `classes`'),
    appreciationMinor: minor('Change of the total since the previous point minus the contribution; income paid in cash is inside it'),
    incomeMinor: minor('Income (dividends, interest) paid since the previous point; informative, already inside appreciationMinor'),
    quality: z.object({
        estimatedShareBps: bps('Share of the value priced by an estimate (own last trade, average price, projected curve), basis points'),
        missingCount: z.number().int().describe('Holdings without price at the point; they are out of the value and of the contribution'),
        notClosingCount: z.number().int().describe('Assets whose operations do not explain the quantity at the point')
    })
});

const classSchema = z.object({
    classId: z.string().uuid().describe('Asset class id'),
    systemKey: z.string().nullable().describe('Key of a default class; null for a user class'),
    name: z.string().nullable().describe('Name chosen by the user; null when the default name of the key applies. Untrusted text'),
    displayName: z.string().describe('Name to show, resolved in the language of the request'),
    colorKey: z.string().describe('Color token of the class'),
    sortOrder: z.number().int().describe('Order of the class')
});

const periodSchema = z.object({
    fromDate: z.string().regex(DATE).describe('Date of the first point of the window'),
    toDate: z.string().regex(DATE).describe('Date of the last point of the window'),
    startMinor: minor('Total of the first point of the window'),
    endMinor: minor('Total of the last point of the window; endMinor - startMinor = contributionMinor + appreciationMinor'),
    contributionMinor: minor('Net contribution of the points after the first one of the window'),
    appreciationMinor: minor('Appreciation of the points after the first one of the window'),
    incomeMinor: minor('Income of the points after the first one of the window; already inside appreciationMinor'),
    contributionByClass: z.array(classContributionSchema).describe('Where the contribution of the window went, in the order of `classes`')
});

const rankingSchema = z.object({
    classId: classIdSchema,
    startMinor: minor('Value of the class at the first point of the window'),
    endMinor: minor('Value of the class at the last point of the window'),
    variationMinor: minor('endMinor - startMinor; the ranking is ordered by it, descending'),
    contributionMinor: minor('Net contribution to the class in the window'),
    appreciationMinor: minor('variationMinor - contributionMinor'),
    startShareBps: bps('Share of the class at the first point, basis points'),
    endShareBps: bps('Share of the class at the last point, basis points')
});

export const evolutionResponseSchema = z.object({
    baseCurrency: z.enum(['BRL', 'USD']).describe('Currency of every amount'),
    status: z
        .nativeEnum(EVOLUTION_STATUSES)
        .describe(
            '`ready`; `building` while the past months are being rebuilt from the operations (read again later); ' +
                '`empty` when the account has no holding and no history (points is empty)'
        ),
    classes: z.array(classSchema).describe('Classes of today, by sort order. A null classId in the series is the bucket without class'),
    points: z.array(pointSchema).describe('One point per monthly photo in the window, oldest first, then the point of today'),
    period: periodSchema.nullable().describe('Totals of the window; null when there is no point'),
    ranking: z
        .array(rankingSchema)
        .describe('Classes by variation in the window, largest first; classes with no value and no contribution in the window come last'),
    firstContribution: z
        .object({
            month: z.string().regex(MONTH).describe('Month of the first contribution, YYYY-MM'),
            totalMinor: minor('Net contributions since then, from the operations and the titles, without depending on any price')
        })
        .nullable()
        .describe('Null when the account has no contribution')
});

export type EvolutionResponse = z.infer<typeof evolutionResponseSchema>;

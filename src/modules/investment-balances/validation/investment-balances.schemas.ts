import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { BALANCE_GROUPS, BALANCE_SOURCES, REPLACED_KINDS } from '../domain/investment-balances.types';

const label = z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((text: string): boolean => !text.includes('\u0000'))
    .nullable();
const group = z.enum(BALANCE_GROUPS).describe('Investment group, independent of the portfolio classes');
const valueMinor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).describe('Balance in BRL cents, including zero');
const valueDate = z
    .string()
    .date()
    .refine((day: string): boolean => !day.startsWith('0000'))
    .describe('Balance date, YYYY-MM-DD');
const inputDate = valueDate
    .optional()
    .describe('Balance date, YYYY-MM-DD. Defaults to today in the company time zone; a date after today answers 422');
const id = z.string().uuid().describe('Investment balance id');
const uniqueIds = (ids: readonly string[]): boolean => new Set(ids).size === ids.length;
const fields = z
    .object({
        name: label.describe('Name of the balance, null for an unnamed balance'),
        bank: label.describe('Bank when known'),
        product: label.describe('Product when known'),
        uncertain: z.boolean().describe('Whether this balance needs confirmation'),
        valueMinor,
        valueDate
    })
    .strict();

export const replacedTargetSchema = z
    .object({
        kind: z.enum(REPLACED_KINDS).describe('Kind of holding replaced by this balance: position or fixed_income'),
        id: z.string().uuid().describe('Identifier of the replaced position or fixed income title')
    })
    .strict()
    .describe('Position or fixed income title replaced by this balance in the unified portfolio sum');

export const correctBalanceSchema = fields.partial().extend({ valueMinor, valueDate: inputDate });
export const addBalanceSchema = correctBalanceSchema
    .extend({
        group: group.optional(),
        replaces: replacedTargetSchema.optional()
    })
    .strict()
    .refine(
        (value: { readonly group?: unknown; readonly replaces?: unknown }): boolean =>
            value.group !== undefined || value.replaces !== undefined,
        { message: 'group is required when replaces is not provided', path: ['group'] }
    );
export const setGroupTotalSchema = z.object({ group, valueMinor, valueDate: inputDate }).strict();
export const balanceParamsSchema = z.object({ id }).strict();

export const balanceSchema = fields.extend({
    id,
    group,
    currency: z.literal('BRL').describe('Currency of the balance'),
    source: z.enum(BALANCE_SOURCES).describe('Origin of the balance'),
    isGroupTotal: z.boolean().describe('True for the amount that replaced the previous balances of this group'),
    replaces: replacedTargetSchema
        .nullable()
        .describe('Position or fixed income title replaced by this balance in the unified portfolio, or null')
});
export const balancesSchema = z.array(balanceSchema).describe('All active balances of the company');

export const undoBalanceSchema = z
    .object({
        changeId: z.string().uuid().describe('Identifier of the last write'),
        balanceId: id
    })
    .strict()
    .describe('Pass this object unchanged to undo the write');
export const batchUndoBalanceSchema = z
    .object({
        changeId: z.string().uuid().describe('Identifier of the last batch write'),
        balanceIds: z
            .array(id)
            .min(1)
            .refine(uniqueIds, { message: 'balanceIds must not contain duplicates' })
            .describe('Identifiers of the balances written in the batch')
    })
    .strict()
    .describe('Pass this object unchanged to undo the batch write');
export const undoBalanceRequestSchema = z
    .object({
        changeId: z.string().uuid().describe('Identifier of the last write'),
        balanceId: id.optional().describe('Investment balance id returned by a single-balance write'),
        balanceIds: z
            .array(id)
            .min(1)
            .refine(uniqueIds, { message: 'balanceIds must not contain duplicates' })
            .optional()
            .describe('Investment balance ids returned by a batch write')
    })
    .strict()
    .refine(
        (value: { readonly balanceId?: unknown; readonly balanceIds?: unknown }): boolean =>
            (value.balanceId !== undefined) !== (value.balanceIds !== undefined),
        { message: 'Provide either balanceId or balanceIds', path: ['balanceId'] }
    )
    .describe('Pass the undo object returned by a single or batch write unchanged to revert it');
export const balanceWriteSchema = z.object({
    balance: balanceSchema.describe('Balance after the write'),
    undo: undoBalanceSchema
});
export const balanceBatchWriteSchema = z.object({
    balances: z.array(balanceSchema).min(1).describe('Balances created by the batch write'),
    undo: batchUndoBalanceSchema
});
export const replacedGroupItemSchema = z.object({
    kind: z.enum(['position', 'fixed_income', 'balance']).describe('Kind of item replaced by the group total'),
    id: z.string().uuid().describe('Identifier of the replaced position, fixed income title or balance'),
    name: z.string().nullable().describe('Display name of the replaced item'),
    symbol: z.string().nullable().describe('Ticker symbol when the replaced item is a position or replaces one'),
    valueMinor: valueMinor
        .nullable()
        .describe('Value of the item in BRL cents before replacement, or null when a quote or exchange rate is missing'),
    valueDate: valueDate.nullable().describe('Date of the item value when known, YYYY-MM-DD'),
    missingQuote: z.boolean().describe('True when a replaced position has no quote or manual price'),
    missingRate: z.boolean().describe('True when a replaced non-BRL holding cannot be converted for lack of USD exchange rate'),
    replaces: replacedTargetSchema
        .nullable()
        .describe('Replaced holding reference when the superseded item was itself a replacement balance')
});
export const groupTotalWriteSchema = balanceWriteSchema.extend({
    replacedItems: z
        .array(replacedGroupItemSchema)
        .describe('Positions, fixed income titles and previous balances in this group superseded by the group total')
});
export const balanceRemovalSchema = balanceWriteSchema.pick({ undo: true });
export const balanceUndoResultSchema = z.object({
    revertedIds: z.array(id).describe('Balances restored or removed by this request'),
    skippedIds: z.array(id).describe('Balances left untouched because the operation was superseded or a row changed')
});

export const holdingSnapshotSchema = z.discriminatedUnion('kind', [
    z
        .object({
            kind: z.literal('position'),
            quantity: z.string(),
            averagePrice: z.string().nullable()
        })
        .strict(),
    z
        .object({
            kind: z.literal('fixed_income'),
            appliedMinor: z.number().int(),
            appliedAt: z.string(),
            currency: z.string()
        })
        .strict()
]);

export const balanceInverseSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('insert'), replacedIds: z.array(id) }),
    z.object({ kind: z.literal('insert_batch'), balanceIds: z.array(id).min(1) }),
    z.object({
        kind: z.literal('correct'),
        previous: fields,
        previousGroup: group.optional(),
        previousSnapshot: holdingSnapshotSchema.nullable().optional()
    }),
    z.object({ kind: z.literal('remove') })
]);

export class BalanceParamsDto extends createZodDto(balanceParamsSchema) {}
export class AddBalanceDto extends createZodDto(addBalanceSchema) {}
export class SetGroupTotalDto extends createZodDto(setGroupTotalSchema) {}
export class CorrectBalanceDto extends createZodDto(correctBalanceSchema) {}
export class UndoBalanceDto extends createZodDto(undoBalanceRequestSchema) {}

export type BalanceFields = z.infer<typeof fields>;
export type ReplacedTarget = z.infer<typeof replacedTargetSchema>;
export type InvestmentBalance = z.infer<typeof balanceSchema>;
export type BalanceUndoRef = z.infer<typeof undoBalanceSchema>;
export type BatchUndoBalance = z.infer<typeof batchUndoBalanceSchema>;
export type BalanceWrite = z.infer<typeof balanceWriteSchema>;
export type BalanceBatchWrite = z.infer<typeof balanceBatchWriteSchema>;
export type ReplacedGroupItem = z.infer<typeof replacedGroupItemSchema>;
export type GroupTotalWrite = z.infer<typeof groupTotalWriteSchema>;
export type BalanceRemoval = z.infer<typeof balanceRemovalSchema>;
export type BalanceUndoResult = z.infer<typeof balanceUndoResultSchema>;
export type BalanceInverse = z.infer<typeof balanceInverseSchema>;

import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { BALANCE_GROUPS, BALANCE_SOURCES } from '../domain/investment-balances.types';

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

export const correctBalanceSchema = fields.partial().extend({ valueMinor, valueDate: inputDate });
export const addBalanceSchema = correctBalanceSchema.extend({ group });
export const setGroupTotalSchema = z.object({ group, valueMinor, valueDate: inputDate }).strict();
export const balanceParamsSchema = z.object({ id }).strict();

export const balanceSchema = fields.extend({
    id,
    group,
    currency: z.literal('BRL').describe('Currency of the balance'),
    source: z.enum(BALANCE_SOURCES).describe('Origin of the balance'),
    isGroupTotal: z.boolean().describe('True for the amount that replaced the previous balances of this group')
});
export const balancesSchema = z.array(balanceSchema).describe('All active balances of the company');

export const undoBalanceSchema = z
    .object({
        changeId: z.string().uuid().describe('Identifier of the last write'),
        balanceId: id
    })
    .strict()
    .describe('Pass this object unchanged to undo the write');
export const balanceWriteSchema = z.object({
    balance: balanceSchema.describe('Balance after the write'),
    undo: undoBalanceSchema
});
export const balanceRemovalSchema = balanceWriteSchema.pick({ undo: true });
export const balanceUndoResultSchema = z.object({
    revertedIds: z.array(id).describe('Balances restored or removed by this request'),
    skippedIds: z.array(id).describe('Balances left untouched because the operation was superseded or a row changed')
});

export const balanceInverseSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('insert'), replacedIds: z.array(id) }),
    z.object({ kind: z.literal('correct'), previous: fields }),
    z.object({ kind: z.literal('remove') })
]);

export class BalanceParamsDto extends createZodDto(balanceParamsSchema) {}
export class AddBalanceDto extends createZodDto(addBalanceSchema) {}
export class SetGroupTotalDto extends createZodDto(setGroupTotalSchema) {}
export class CorrectBalanceDto extends createZodDto(correctBalanceSchema) {}
export class UndoBalanceDto extends createZodDto(undoBalanceSchema) {}

export type BalanceFields = z.infer<typeof fields>;
export type InvestmentBalance = z.infer<typeof balanceSchema>;
export type BalanceWrite = z.infer<typeof balanceWriteSchema>;
export type BalanceRemoval = z.infer<typeof balanceRemovalSchema>;
export type BalanceUndoResult = z.infer<typeof balanceUndoResultSchema>;
export type BalanceInverse = z.infer<typeof balanceInverseSchema>;

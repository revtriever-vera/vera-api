import { z } from 'zod';
import {
    BANK_IDS,
    GOAL_CHOICES_BPS,
    INITIAL_SPENDING_STATE,
    MAX_INCOME_MINOR,
    SPEND_PATHS
} from '../domain/script/spending/spending.types';

const goalBpsSchema = z.union([z.literal(GOAL_CHOICES_BPS[0]), z.literal(GOAL_CHOICES_BPS[1]), z.literal(GOAL_CHOICES_BPS[2])]);

const incomeMinorSchema = z.number().int().min(1).max(MAX_INCOME_MINOR);

export const spendingActionSchemas = [
    z.object({ type: z.literal('SPEND_PATH'), path: z.enum(SPEND_PATHS) }),
    z.object({ type: z.literal('PICK_BANK'), bank: z.enum(BANK_IDS) }),
    z.object({ type: z.literal('CREDENTIALS_SAVED') }),
    z.object({ type: z.literal('PLUGGY_CONNECTED') }),
    z.object({ type: z.literal('CONFIRM_STATEMENT') }),
    z.object({ type: z.literal('REVIEW_UNCATEGORIZED'), now: z.boolean() }),
    z.object({ type: z.literal('GOAL'), goalBps: goalBpsSchema.nullable(), incomeMinor: incomeMinorSchema.nullable().default(null) })
] as const;

export const spendingActionFields = {
    path: z
        .enum(SPEND_PATHS)
        .optional()
        .describe('SPEND_PATH only: `pluggy` (Sincronização automática), `statement` (Mandar o extrato) or `later`'),
    bank: z.enum(BANK_IDS).optional().describe('PICK_BANK only: the bank of the statement, or `otherbank`'),
    goalBps: goalBpsSchema
        .nullable()
        .optional()
        .describe(
            'GOAL only: the monthly savings goal as a share of the income, in basis points (1000 = 10%, 2000 = 20%, 3000 = 30%); `null` for "Sem meta por enquanto", which saves no goal'
        ),
    incomeMinor: incomeMinorSchema
        .nullable()
        .optional()
        .describe(
            'GOAL only, optional: the monthly income the person typed in the `income` card, in cents (BRL). Saved as the declared ' +
                'income of PUT /spending/settings, with `incomeMode` `declared`, also with `goalBps: null`. `null` (as the goal chips carry it) saves no income'
        )
};

export const SPENDING_REQUIRED_FIELDS: Readonly<Record<string, readonly string[]>> = {
    SPEND_PATH: ['path'],
    PICK_BANK: ['bank'],
    REVIEW_UNCATEGORIZED: ['now'],
    GOAL: ['goalBps']
};

export const spendingStateSchema = z
    .object({
        bank: z.enum(BANK_IDS).nullable(),
        connections: z.number().int().nonnegative(),
        uncategorized: z.number().int().nonnegative(),
        review: z
            .object({ previewId: z.string().uuid(), transactions: z.number().int(), suggestedAccountId: z.string().uuid().nullable() })
            .nullable(),
        consent: z.object({ sha256: z.string(), step: z.string() }).nullable()
    })
    .default(INITIAL_SPENDING_STATE);

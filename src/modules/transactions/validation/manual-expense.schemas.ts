import { z } from 'zod';
import { MANUAL_EXPENSE_DESCRIPTION_MAX } from '../domain/manual-expense';

export const transactionCreateInputSchema = z
    .object({
        amount: z.number().finite().describe('Amount spent, in reais, positive (80 for R$ 80,00; 32.5 for R$ 32,50)'),
        description: z
            .string()
            .trim()
            .min(1)
            .max(MANUAL_EXPENSE_DESCRIPTION_MAX)
            .describe('Short word for what it was, as the person said it'),
        date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional()
            .describe('Day of the expense, YYYY-MM-DD, only when the person says it; today when absent'),
        categoryKey: z
            .string()
            .min(1)
            .max(64)
            .optional()
            .describe('Category key from list_categories, only when the person names a category')
    })
    .strict();

export type TransactionCreateInput = z.infer<typeof transactionCreateInputSchema>;

export const manualExpensePayloadSchema = z.object({
    proposalId: z.string().uuid(),
    amountMinor: z.number().int().positive(),
    description: z.string().min(1),
    date: z.string(),
    today: z.string(),
    categoryId: z.string().uuid().nullable(),
    categoryLabel: z.string().nullable()
});

export type ManualExpensePayload = z.infer<typeof manualExpensePayloadSchema>;

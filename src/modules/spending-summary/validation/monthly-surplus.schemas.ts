import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CARD_ISSUES, ENTRY_KINDS, SURPLUS_REASONS } from '../domain/monthly-surplus.types';

const confirmed = z.boolean().describe('Manual confirmation of full coverage. Undoing a statement covering this month invalidates it');
const month = z.string().describe('Calendar month, YYYY-MM, from 2000-01 to the current month');
const revision = z.string().uuid().nullable().describe('Revision of the manual confirmation, null before the first change');

export const confirmationChangeSchema = z
    .object({
        month,
        confirmed,
        expectedRevision: revision.describe('Revision last read for this month. Use the revision returned by the write when undoing it')
    })
    .strict();

export class ConfirmationChangeDto extends createZodDto(confirmationChangeSchema) {}

export const confirmationResultSchema = z.object({
    month,
    confirmed,
    revision,
    previousConfirmed: z.boolean().describe('Value before this request. Restore it only for a changed outcome'),
    outcome: z
        .enum(['changed', 'unchanged', 'conflict'])
        .describe('A conflict preserves a newer confirmation and returns its current value')
});

const coverageSchema = z.object({
    confirmed,
    revision,
    complete: z
        .boolean()
        .describe(
            'A closed month covered by statements or manual confirmation. After invalidation, a new statement for the month allows automatic coverage again'
        ),
    incompleteAccountIds: z.array(z.string().uuid()).describe('Bank and card accounts without evidence of full coverage')
});

const entrySchema = z.object({
    transactionId: z.string().uuid().describe('Transaction contributing to the breakdown'),
    accountId: z.string().uuid().describe('Financial account of the transaction'),
    categoryId: z.string().uuid().nullable().describe('Current spending category, null when uncategorized'),
    date: z.string().describe('Original transaction date, YYYY-MM-DD'),
    description: z.string().describe('Original transaction description'),
    kind: z.enum(ENTRY_KINDS).describe('How the transaction was counted. A card payment contributes only its undetailed portion'),
    amountMinor: z.number().int().describe('Signed posted amount in BRL cents'),
    countedMinor: z
        .number()
        .int()
        .describe('Signed contribution to savings in BRL cents, zero for unverified inflows and settled payments'),
    cardIssue: z.enum(CARD_ISSUES).nullable().describe('Why the payment needs review, even when several cards cover the full amount'),
    refundOfId: z.string().uuid().nullable().describe('Purchase whose month this refund reduces, when matched')
});

export const monthlySurplusSchema = z.object({
    status: z.enum(['certain', 'partial', 'no_income']).describe('No income takes priority over partial coverage'),
    reasons: z
        .array(z.enum(SURPLUS_REASONS))
        .describe('Missing evidence, unverified inflows or card payment issues during the month or up to 45 days after it ends'),
    incomeMinor: z.number().int().describe('Recognized transaction income in BRL cents'),
    expensesMinor: z.number().int().describe('Net expenses in BRL cents, including undetailed card payments'),
    savedMinor: z.number().int().nullable().describe('Income minus expenses in BRL cents, null without recognized income'),
    undetailedCardMinor: z.number().int().describe('Card payments not covered by purchases in BRL cents'),
    unverifiedInflowMinor: z.number().int().describe('Uncategorized inflows in BRL cents, excluded from income'),
    coverage: coverageSchema.describe('Evidence for the calendar month and current manual confirmation'),
    entries: z.array(entrySchema).describe('Transactions behind the totals, including matched refunds posted in another month')
});

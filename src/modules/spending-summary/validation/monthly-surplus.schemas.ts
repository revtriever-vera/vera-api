import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { MONTHLY_PLAN_KINDS } from '../domain/monthly-plan.types';
import { CARD_ISSUES, ENTRY_KINDS, SURPLUS_INCOME_SOURCES, SURPLUS_REASONS } from '../domain/monthly-surplus.types';
import { MAX_DECLARED_INCOME_MINOR } from '../domain/spending-summary.types';

const confirmed = z.boolean().describe('Whether the user confirmed this month as complete');
const month = z.string().describe('Calendar month, YYYY-MM, from 2000-01 to the current month');
const revision = z.string().uuid().nullable().describe('Revision of the manual confirmation, null before the first change');
const planRevision = z.string().uuid().nullable().describe('Revision of the effective monthly plan value, null before the first change');
const planAmountMinor = z
    .number()
    .int()
    .min(1)
    .max(MAX_DECLARED_INCOME_MINOR)
    .nullable()
    .describe('Positive monthly amount in BRL integer cents, or null when cleared');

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

export const monthlyPlanChangeSchema = z
    .object({
        month,
        amountMinor: planAmountMinor.optional(),
        inherit: z
            .boolean()
            .optional()
            .describe('When true, removes this month own entry so it inherits earlier months; omit amountMinor or send null'),
        expectedRevision: planRevision.describe(
            'Revision last read for this month and kind. Use the revision returned by the write when undoing it'
        )
    })
    .strict()
    .refine(
        (input: { amountMinor?: number | null; inherit?: boolean }): boolean =>
            input.inherit === true ? input.amountMinor === undefined || input.amountMinor === null : input.amountMinor !== undefined,
        {
            path: ['amountMinor'],
            message: 'Send amountMinor unless inherit is true; when inherit is true, omit amountMinor or send null'
        }
    );

export class MonthlyPlanChangeDto extends createZodDto(monthlyPlanChangeSchema) {}

export const monthlyPlanResultSchema = z.object({
    month,
    kind: z.enum(MONTHLY_PLAN_KINDS).describe('Plan kind updated: declared monthly income or monthly savings goal'),
    amountMinor: planAmountMinor,
    effectiveFrom: z.string().nullable().describe('First month (YYYY-MM) where the active value takes effect, null when cleared'),
    inherited: z.boolean().describe('True when this month currently inherits from earlier months rather than holding its own entry'),
    previousAmountMinor: planAmountMinor.describe('Own value before this request, or null when cleared or previously inherited'),
    previousInherited: z
        .boolean()
        .describe('True when this month had no own entry before this request. Send as inherit with previousAmountMinor to undo'),
    revision: planRevision,
    outcome: z.enum(['changed', 'unchanged']).describe('Whether this month own entry changed or already matched the requested state')
});

const coverageSchema = z.object({
    confirmed,
    revision,
    complete: z.boolean().describe('The month has ended and all bank and card statements cover it or the user confirmed coverage'),
    incompleteAccountIds: z.array(z.string().uuid()).describe('Bank and card accounts without evidence of full coverage')
});

const surplusIncomeSchema = z.object({
    source: z
        .enum(SURPLUS_INCOME_SOURCES)
        .describe('Which income drives savedMinor: declared replaces statement income; none when neither exists'),
    effectiveMinor: z.number().int().nullable().describe('Active monthly income in BRL cents, null when source is none'),
    statementMinor: z.number().int().describe('Income recognized from the statement transactions in BRL cents, kept separate'),
    declaredMinor: planAmountMinor.describe('User-declared monthly income effective for this month in BRL cents, null when not set'),
    declaredEffectiveFrom: z.string().nullable().describe('Month (YYYY-MM) from which the declared income took effect, null when not set'),
    declaredRevision: planRevision.describe('Revision to send as expectedRevision when changing or undoing declared income')
});

const surplusSavingsGoalSchema = z.object({
    defined: z.boolean().describe('True only when the user explicitly defined a savings goal in BRL cents'),
    amountMinor: planAmountMinor.describe('Monthly savings goal in BRL cents, null when no goal is defined'),
    effectiveFrom: z.string().nullable().describe('Month (YYYY-MM) from which the savings goal took effect, null when not defined'),
    revision: planRevision.describe('Revision to send as expectedRevision when changing or undoing the savings goal'),
    gapMinor: z
        .number()
        .int()
        .nullable()
        .describe('Amount still missing to reach the savings goal in BRL cents (0 when met), null without a goal or without income'),
    excessMinor: z
        .number()
        .int()
        .nullable()
        .describe('Amount saved above the savings goal in BRL cents (0 when below or exact), null without a goal or without income')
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
        .describe(
            'Signed contribution to savings in BRL cents; zero for unverified inflows, settled payments and statement income replaced by declared income'
        ),
    cardIssue: z.enum(CARD_ISSUES).nullable().describe('Why the payment needs review, even when several cards cover the full amount'),
    refundOfId: z.string().uuid().nullable().describe('Purchase whose month this refund reduces, when matched')
});

export const monthlySurplusSchema = z.object({
    status: z.enum(['certain', 'partial', 'no_income']).describe('No income takes priority over partial coverage'),
    reasons: z
        .array(z.enum(SURPLUS_REASONS))
        .describe('Missing evidence, unverified inflows or card payment issues during the month or up to 45 days after it ends'),
    incomeMinor: z.number().int().describe('Effective monthly income in BRL cents (declared when set, otherwise statement income)'),
    income: surplusIncomeSchema.describe('Declared and statement income kept separate, with the active source and revision'),
    expensesMinor: z.number().int().describe('Net expenses in BRL cents, including undetailed card payments'),
    savedMinor: z.number().int().nullable().describe('Effective income minus expenses in BRL cents, null without effective income'),
    savingsGoal: surplusSavingsGoalSchema.describe('Explicit monthly savings goal in BRL cents and server-computed gap'),
    undetailedCardMinor: z.number().int().describe('Card payments not covered by purchases in BRL cents'),
    unverifiedInflowMinor: z.number().int().describe('Uncategorized inflows in BRL cents, excluded from income'),
    coverage: coverageSchema.describe('Evidence for the calendar month and current manual confirmation'),
    entries: z.array(entrySchema).describe('Transactions behind the totals, including matched refunds posted in another month')
});

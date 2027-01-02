import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { daysBetween, isValidDate } from '../domain/calendar';
import {
    ACCOUNT_KINDS,
    ACCOUNT_NAME_MAX_LENGTH,
    ACCOUNT_SOURCES,
    CATEGORY_ORIGINS,
    DEFAULT_PAGE_SIZE,
    DESCRIPTION_MAX_LENGTH,
    DIRECTIONS,
    MAX_PAGE_SIZE,
    MAX_RANGE_DAYS,
    PUBLIC_TRANSACTION_SOURCES,
    RULE_REVERT_ACTIONS,
    RULE_SCOPES,
    SEARCH_MAX_LENGTH,
    SEARCH_MIN_LENGTH
} from '../domain/transactions.types';

const CONTROL_CHARACTERS: RegExp = /^[^\p{Cc}]*$/u;
const MONTH_PATTERN: RegExp = /^\d{4}-(0[1-9]|1[0-2])$/;

const dateSchema = z
    .string()
    .refine(isValidDate, { message: 'must be a calendar date in the format YYYY-MM-DD' })
    .describe('Calendar date, YYYY-MM-DD');

export const listQueryBaseSchema = z.object({
    month: z
        .string()
        .regex(MONTH_PATTERN)
        .optional()
        .describe('Calendar month, YYYY-MM. Exclusive with `from` and `to`. Defaults to the current month'),
    from: dateSchema.optional().describe('First day of the range, YYYY-MM-DD. Requires `to`; the range holds at most 400 days'),
    to: dateSchema.optional().describe('Last day of the range, YYYY-MM-DD. Requires `from`'),
    accountId: z.string().uuid().optional().describe('Only transactions of this financial account'),
    categoryId: z.string().uuid().optional().describe('Only transactions of this category. Not accepted with `uncategorized=true`'),
    uncategorized: z.enum(['true', 'false']).optional().describe('`true` lists only the transactions without category'),
    direction: z.nativeEnum(DIRECTIONS).optional().describe('`in` lists positive amounts, `out` negative amounts'),
    q: z
        .string()
        .trim()
        .min(SEARCH_MIN_LENGTH)
        .max(SEARCH_MAX_LENGTH)
        .regex(CONTROL_CHARACTERS)
        .optional()
        .describe('Text search, 2 to 60 characters, in the normalized description and in the payee name'),
    page: z.coerce.number().int().min(1).default(1).describe('Page number, starting at 1'),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE).describe('Items per page, 1 to 200 (default 50)')
});

type ListQuery = z.infer<typeof listQueryBaseSchema>;

function rangeIssue(query: ListQuery): string | null {
    const hasRange: boolean = query.from !== undefined || query.to !== undefined;
    if (query.month !== undefined && hasRange) {
        return 'month cannot be combined with from and to';
    }
    if ((query.from === undefined) !== (query.to === undefined)) {
        return 'from and to must be sent together';
    }
    if (query.from !== undefined && query.to !== undefined) {
        const span: number = daysBetween(query.from, query.to) + 1;
        return query.to < query.from || span > MAX_RANGE_DAYS ? 'the range must be ordered and hold at most 400 days' : null;
    }
    return null;
}

export const listQuerySchema = listQueryBaseSchema.superRefine((query: ListQuery, context: z.RefinementCtx): void => {
    const issue: string | null = rangeIssue(query);
    if (issue !== null) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: issue, path: ['from'] });
    }
    if (query.categoryId !== undefined && query.uncategorized === 'true') {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'categoryId cannot be combined with uncategorized=true',
            path: ['categoryId']
        });
    }
});

export const transactionViewSchema = z.object({
    id: z.string().uuid().describe('Transaction id'),
    accountId: z.string().uuid().describe('Financial account id'),
    accountName: z.string().describe('Name of the financial account'),
    date: z.string().describe('Calendar date the bank reports, YYYY-MM-DD; has no time zone'),
    amountMinor: z.number().int().describe('Signed amount in the smallest unit of the currency; negative is money out'),
    currency: z.string().length(3).describe('Currency of the account, ISO 4217'),
    description: z.string().describe('Description as the bank reported it'),
    counterpartyName: z.string().nullable().describe('Payee or payer name when the source reports it; never the document'),
    categoryId: z.string().uuid().nullable().describe('Category of the transaction; null when it has none'),
    categorySource: z.nativeEnum(CATEGORY_ORIGINS).describe('How the category was chosen; `user` is never overwritten by a sync or a rule'),
    ruleId: z.string().uuid().nullable().describe('Rule that categorized the transaction, when categorySource is `rule`'),
    source: z
        .nativeEnum(PUBLIC_TRANSACTION_SOURCES)
        .describe(
            'Where the transaction came from; `bank_connection` is a connected bank and `model` is a PDF or image statement read by the language model'
        ),
    installment: z
        .object({ number: z.number().int(), total: z.number().int() })
        .nullable()
        .describe('Installment of a purchase paid in parts; null otherwise'),
    isSample: z.boolean().describe('True for example data created during onboarding'),
    isRecurring: z.boolean().describe('True when the transaction is a charge of a confirmed recurring series (subscription or bill)')
});

export const transactionTotalsSchema = z.object({
    inMinor: z.number().int().describe('Sum of the positive amounts of the whole query, not only of the page'),
    outMinor: z.number().int().describe('Sum of the negative amounts of the whole query (a negative number), not only of the page'),
    count: z.number().int().describe('Number of transactions of the whole query')
});

export const transactionListSchema = z.object({
    data: z.array(transactionViewSchema).describe('Transactions of the page, newest first'),
    pagination: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        totalRecords: z.number().int(),
        totalPages: z.number().int()
    }),
    totals: transactionTotalsSchema
});

export const uncategorizedCountSchema = z.object({
    count: z.number().int().describe('Outgoing transactions without category, of all time or of `month`, example data excluded')
});

const uncategorizedMonthSchema = z
    .string()
    .regex(MONTH_PATTERN)
    .optional()
    .describe('Calendar month, YYYY-MM. Without it, all time (what the counter of the menu shows)');

export const uncategorizedCountQuerySchema = z.object({
    month: uncategorizedMonthSchema
});

export const uncategorizedGroupsQuerySchema = z.object({
    month: uncategorizedMonthSchema,
    direction: z
        .nativeEnum(DIRECTIONS)
        .optional()
        .describe('`out` (default) groups the money out, the same transactions `uncategorized-count` counts; `in` groups the money in')
});

export const uncategorizedGroupSchema = z.object({
    scope: z
        .nativeEnum(RULE_SCOPES)
        .describe('`counterparty` when the transactions share a payee, `description` when they share the normalized description'),
    key: z
        .string()
        .describe('What the rule matches: the payee key (never the document) or the normalized description. Send it back to categorize'),
    label: z.string().describe('Text to show for the group: the payee name, or the description as the bank reported it'),
    direction: z.nativeEnum(DIRECTIONS).describe('`out` for money out, `in` for money in'),
    currency: z.string().length(3).describe('Currency of the transactions of the group, ISO 4217'),
    count: z.number().int().describe('Transactions without category in the group'),
    totalMinor: z.number().int().describe('Signed sum of the group in the smallest unit of the currency; negative is money out'),
    examples: z.array(transactionViewSchema).max(3).describe('Up to three transactions of the group, newest first')
});

export const uncategorizedGroupsSchema = z.object({
    month: z.string().nullable().describe('Month of the query, YYYY-MM; null for all time'),
    direction: z.nativeEnum(DIRECTIONS).describe('Direction of the query'),
    count: z
        .number()
        .int()
        .describe('Sum of the counts of the groups; equals `uncategorized-count` for the same month when direction is `out`'),
    groups: z.array(uncategorizedGroupSchema).describe('Groups from the largest (most transactions) to the smallest')
});

export const categorizeGroupSchema = z
    .object({
        scope: z.nativeEnum(RULE_SCOPES).describe('`scope` of the group'),
        key: z.string().max(DESCRIPTION_MAX_LENGTH).describe('`key` of the group; empty answers 422 categories.invalid_rule'),
        direction: z.nativeEnum(DIRECTIONS).describe('`direction` of the group'),
        categoryId: z
            .string()
            .uuid()
            .describe('Category for every transaction of the group, and from now on for the same payee or description')
    })
    .strict();

export const transactionIdParamsSchema = z.object({
    id: z.string().uuid().describe('Transaction id')
});

export const recategorizeSchema = z
    .object({
        categoryId: z.string().uuid().nullable().describe('Category chosen by the user; null goes back to the automatic categorization'),
        rule: z
            .object({
                scope: z.nativeEnum(RULE_SCOPES).describe('`counterparty` matches the same payee, `description` the same description'),
                applyToPast: z
                    .boolean()
                    .default(true)
                    .describe(
                        'Whether past transactions that match are recategorized now (default true). Set false to apply only to future transactions'
                    )
            })
            .strict()
            .nullable()
            .optional()
            .describe(
                'Also create or update the rule "always to this category"; with `applyToPast` (default true) it also applies to the past in the same database transaction'
            )
    })
    .strict()
    .refine((body) => body.rule === null || body.rule === undefined || body.categoryId !== null, {
        message: 'a rule needs a category',
        path: ['rule']
    });

export const ruleViewSchema = z.object({
    id: z.string().uuid().describe('Rule id'),
    matchType: z.enum(['counterparty', 'description', 'contains']).describe('Kind of match of the rule'),
    label: z.string().describe('Text shown to the user, e.g. the payee name; never the document'),
    appliesTo: z.enum(['out', 'in', 'any']).describe('Direction the rule applies to'),
    categoryId: z.string().uuid().describe('Category the rule assigns'),
    createdAt: z.string().datetime().describe('Creation instant, ISO 8601 UTC'),
    updatedAt: z.string().datetime().describe('Last change instant, ISO 8601 UTC')
});

export const groupCategorizedSchema = z.object({
    rule: ruleViewSchema.describe('The rule "always to this category" created or updated for the group'),
    recategorized: z.number().int().describe('Transactions whose category changed because of the rule, the group included')
});

export const recategorizedSchema = z.object({
    transaction: transactionViewSchema,
    rule: ruleViewSchema.nullable().describe('The rule created or updated; null when the request asked for none'),
    recategorized: z.number().int().describe('Other transactions whose category changed because of the rule'),
    correctionId: z
        .string()
        .uuid()
        .describe('Identifier of this category correction; send it to `POST /spending/transactions/{id}/revert` to undo it')
});

export const revertRecategorizeSchema = z
    .object({
        correctionId: z
            .string()
            .uuid()
            .describe('Identifier returned as `correctionId` by the `PATCH /spending/transactions/{id}` call to undo')
    })
    .strict();

export const revertedRecategorizeSchema = z.object({
    transaction: transactionViewSchema.describe('Transaction restored to its previous category and origin'),
    rule: ruleViewSchema
        .nullable()
        .describe('Rule restored to its previous category when the correction updated an existing rule; null otherwise'),
    ruleAction: z
        .nativeEnum(RULE_REVERT_ACTIONS)
        .describe('`none` when no rule changed, `removed` when a created rule was deleted, `restored` when an existing rule was restored')
});

export const accountViewSchema = z.object({
    id: z.string().uuid().describe('Financial account id'),
    name: z.string().describe('Name of the account'),
    kind: z.nativeEnum(ACCOUNT_KINDS).describe('Kind of account'),
    institutionName: z.string().nullable().describe('Name of the bank or institution'),
    institutionLogoUrl: z
        .string()
        .max(800)
        .startsWith('/spending/institution-logos/')
        .nullable()
        .describe('API-relative provider or official bank logo path. Null when unavailable, show only the bank name'),
    numberLast4: z
        .string()
        .length(4)
        .nullable()
        .describe('Last four digits of the account or card number; the full number is never stored'),
    currency: z.string().length(3).describe('Currency of the account, ISO 4217'),
    source: z
        .nativeEnum(ACCOUNT_SOURCES)
        .describe('`bank_connection` accounts come from a bank connection; `file` accounts come from imported statements'),
    transactionCount: z.number().int().describe('Number of transactions of the account'),
    lastTransactionDate: z.string().nullable().describe('Date of the newest transaction, YYYY-MM-DD'),
    isSample: z.boolean().describe('True for example data created during onboarding')
});

export const accountListSchema = z.object({
    accounts: z.array(accountViewSchema).describe('Financial accounts of the company, oldest first')
});

export const renameAccountSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1)
            .max(ACCOUNT_NAME_MAX_LENGTH)
            .regex(CONTROL_CHARACTERS)
            .describe('New name of the account, 1 to 60 characters without control characters')
    })
    .strict();

export const accountIdParamsSchema = z.object({
    id: z.string().uuid().describe('Financial account id')
});

export class ListQueryDto extends createZodDto(listQuerySchema) {}
export class TransactionIdParamsDto extends createZodDto(transactionIdParamsSchema) {}
export class RecategorizeDto extends createZodDto(recategorizeSchema) {}
export class RevertRecategorizeDto extends createZodDto(revertRecategorizeSchema) {}
export class UncategorizedCountQueryDto extends createZodDto(uncategorizedCountQuerySchema) {}
export class UncategorizedGroupsQueryDto extends createZodDto(uncategorizedGroupsQuerySchema) {}
export class CategorizeGroupDto extends createZodDto(categorizeGroupSchema) {}
export class RenameAccountDto extends createZodDto(renameAccountSchema) {}
export class AccountIdParamsDto extends createZodDto(accountIdParamsSchema) {}

export const institutionLogoParamsSchema = z.object({
    token: z.string().min(1).max(800).describe('Official bank id or signed provider token from institutionLogoUrl')
});

export class InstitutionLogoParamsDto extends createZodDto(institutionLogoParamsSchema) {}

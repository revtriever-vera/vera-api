import { createZodDto, zodToOpenAPI } from 'nestjs-zod';
import { z, ZodTypeAny } from 'zod';
import {
    CsvMapping,
    DATE_FORMATS,
    IMPORT_FORMAT_VALUES,
    IMPORT_STATUS_VALUES,
    MAX_FIELD_BYTES,
    MAX_REJECTION_EXAMPLES,
    NEW_ACCOUNT_KINDS,
    PREVIEW_SAMPLE_SIZE,
    REJECTION_REASON_VALUES,
    STORED_FORMAT_VALUES
} from '../domain/statement-import.types';

const ACCOUNT_NAME_MAX_LENGTH: number = 60;
const INSTITUTION_MAX_LENGTH: number = 60;
const MAX_COLUMN_INDEX: number = 99;
const MAX_PAGE_SIZE: number = 200;
const DEFAULT_PAGE_SIZE: number = 50;
const CONTROL_CHARACTERS: RegExp = /^[^\p{Cc}]*$/u;

const columnIndex = (description: string): z.ZodNumber => z.number().int().min(0).max(MAX_COLUMN_INDEX).describe(description);

const importFormatSchema = z.enum(IMPORT_FORMAT_VALUES);
const storedFormatSchema = z.enum(STORED_FORMAT_VALUES);

export const csvMappingSchema = z
    .object({
        delimiter: z.enum([',', ';']).optional().describe('Column delimiter; detected from the first line when omitted'),
        hasHeader: z.boolean().describe('True when the first line is a header and holds no transaction'),
        dateColumn: columnIndex('Zero-based index of the date column'),
        descriptionColumn: columnIndex('Zero-based index of the description column'),
        amountColumn: columnIndex('Zero-based index of the signed amount column; exclusive with debitColumn and creditColumn').optional(),
        debitColumn: columnIndex('Zero-based index of the debit column (becomes negative); sent together with creditColumn').optional(),
        creditColumn: columnIndex('Zero-based index of the credit column (becomes positive); sent together with debitColumn').optional(),
        dateFormat: z.enum(DATE_FORMATS).describe('Format of the date column'),
        decimalSeparator: z
            .enum([',', '.'])
            .describe('Decimal separator of the amounts; the other symbol is removed as thousands separator'),
        invertSign: z.boolean().describe('True when the file shows expenses as positive amounts')
    })
    .strict()
    .superRefine((mapping, context): void => {
        const hasSingle: boolean = mapping.amountColumn !== undefined;
        const hasPair: boolean = mapping.debitColumn !== undefined && mapping.creditColumn !== undefined;
        const hasPartialPair: boolean = (mapping.debitColumn === undefined) !== (mapping.creditColumn === undefined);
        if (hasSingle === hasPair || hasPartialPair) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'send amountColumn or the debitColumn and creditColumn pair, never both nor neither'
            });
        }
    });

const mappingTextSchema = z
    .string()
    .max(MAX_FIELD_BYTES)
    .transform((raw: string, context): CsvMapping => {
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'mapping must be valid JSON' });
            return z.NEVER;
        }
        const result = csvMappingSchema.safeParse(parsed);
        if (!result.success) {
            for (const issue of result.error.issues) {
                context.addIssue(issue);
            }
            return z.NEVER;
        }
        return result.data;
    })
    .describe(
        'Column mapping of a generic CSV, as JSON text: { hasHeader, dateColumn, descriptionColumn, amountColumn | debitColumn + creditColumn, dateFormat, decimalSeparator, invertSign, delimiter? }'
    );

export const previewBodySchema = z.object({
    format: importFormatSchema.optional().describe('Forces the format instead of the detected one; ignored for a PDF or an image'),
    mapping: mappingTextSchema.optional(),
    modelConsent: z
        .enum(['true', 'false'])
        .optional()
        .transform((value: 'true' | 'false' | undefined): boolean => value === 'true')
        .describe(
            'Send `true` after the person agrees that this PDF or image goes to a language model, transaction descriptions included (they may hold names of stores and people). Without it, such a file is refused with imports.model_confirmation_required and nothing is sent. Valid only for this request'
        )
});

const accountChoiceShape = {
    accountId: z
        .string()
        .uuid()
        .optional()
        .describe('Existing financial account of the company that receives the transactions; omit all account fields to auto-resolve'),
    newAccountName: z
        .string()
        .trim()
        .min(1)
        .max(ACCOUNT_NAME_MAX_LENGTH)
        .regex(CONTROL_CHARACTERS)
        .optional()
        .describe('Name of a new account to create; exclusive with accountId, omit all account fields to auto-resolve'),
    newAccountKind: z.enum(NEW_ACCOUNT_KINDS).optional().describe('Kind of the new account; required with newAccountName'),
    newAccountInstitution: z
        .string()
        .trim()
        .min(1)
        .max(INSTITUTION_MAX_LENGTH)
        .regex(CONTROL_CHARACTERS)
        .optional()
        .describe('Institution of the new account; defaults to the one found in the file')
};

interface AccountChoiceBody {
    readonly accountId?: string;
    readonly newAccountName?: string;
    readonly newAccountKind?: string;
    readonly newAccountInstitution?: string;
}

function refineAccountChoice(body: AccountChoiceBody, context: z.RefinementCtx): void {
    const hasExisting: boolean = body.accountId !== undefined;
    const hasNew: boolean = body.newAccountName !== undefined && body.newAccountKind !== undefined;
    const incompleteNew: boolean = (body.newAccountName === undefined) !== (body.newAccountKind === undefined);
    const strayInstitution: boolean = body.newAccountInstitution !== undefined && !hasNew;
    if ((hasExisting && hasNew) || incompleteNew || strayInstitution) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'send accountId, newAccountName with newAccountKind, or omit all to let Vera identify the account'
        });
    }
}

export const commitBodySchema = z
    .object({
        format: importFormatSchema.optional().describe('Format of the file; detected from the content when omitted'),
        mapping: mappingTextSchema.optional(),
        replacesImportId: z
            .string()
            .uuid()
            .optional()
            .describe('Import of this exact file to undo atomically when saving to the chosen account'),
        ...accountChoiceShape
    })
    .superRefine(refineAccountChoice);

export const modelCommitBodySchema = z
    .object({
        previewId: z.string().uuid().describe('`model.previewId` returned by the preview of a PDF or image statement'),
        ...accountChoiceShape
    })
    .strict()
    .superRefine(refineAccountChoice);

export const previewExpiredPayloadSchema = z.object({
    previewId: z.string().uuid()
});

export const importIdParamsSchema = z.object({
    id: z.string().uuid().describe('Import id')
});

export const importListQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1).describe('Page number, starting at 1'),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE).describe('Items per page, 1 to 200 (default 50)')
});

const rejectionSchema = z.object({
    line: z.number().int().describe('Line of the file where the row starts, counted from 1'),
    reason: z.enum(REJECTION_REASON_VALUES).describe('Why the row was rejected; the content of the line is never returned')
});

const sampleRowSchema = z.object({
    date: z.string().describe('Transaction date, YYYY-MM-DD'),
    description: z.string().describe('Description of the transaction, up to 200 characters'),
    amountMinor: z.number().int().describe('Signed amount in minor units; negative is an outflow')
});

const modelTransactionSchema = sampleRowSchema.extend({
    line: z.number().int().describe('Position of the transaction in the reading, counted from 1')
});

const modelPreviewSchema = z
    .object({
        previewId: z.string().uuid().describe('Send it to POST /spending/imports/model to save these transactions'),
        expiresAt: z.string().datetime().describe('When the reading is discarded; after that the file must be sent again'),
        transactions: z.array(modelTransactionSchema).describe('Every transaction the model read, for the person to check before saving'),
        pagesNotRead: z
            .array(z.string())
            .describe('Pages of a scanned PDF left unread because the reading cost limit of one file was reached (p3, p4...)')
    })
    .nullable()
    .describe('PDF or image only: what the language model read; null for OFX and CSV');

export const importPreviewSchema = z.object({
    detectedFormat: storedFormatSchema.describe('Format detected from the content; `model` for a PDF or an image'),
    format: storedFormatSchema.describe('Format used to read the file; the forced one when the request sent `format`'),
    fileName: z.string().describe('Base name of the uploaded file, up to 120 characters'),
    rows: z.number().int().describe('Valid rows; for a generic CSV sent without mapping, the data lines found'),
    rejected: z.number().int().describe('Rows that could not be read'),
    rejections: z.array(rejectionSchema).max(MAX_REJECTION_EXAMPLES).describe('Up to 20 examples of rejected rows'),
    periodStart: z.string().nullable().describe('Oldest transaction date, YYYY-MM-DD'),
    periodEnd: z.string().nullable().describe('Newest transaction date, YYYY-MM-DD'),
    currency: z.string().nullable().describe('Currency declared by the file (OFX only); a CSV takes the currency of the account'),
    sample: z.array(sampleRowSchema).max(PREVIEW_SAMPLE_SIZE).describe('First rows of the file, up to 10'),
    columns: z.array(z.string()).nullable().describe('Generic CSV only: the header cells, or "Coluna 1..n" without header'),
    accountHint: z
        .object({
            institution: z.string().nullable().describe('Institution found in the file'),
            numberLast4: z.string().nullable().describe('Last four digits of the account or card number found in the file')
        })
        .nullable()
        .describe('What the file says about its account; null when it says nothing'),
    suggestedAccountId: z
        .string()
        .uuid()
        .nullable()
        .describe('The only account of the company that matches the hint; null on a tie or no match'),
    alreadyImportedAt: z
        .string()
        .datetime()
        .nullable()
        .describe('When the exact same file was imported before; it only warns, it does not block'),
    totals: z
        .object({
            inflowMinor: z.number().int().describe('Sum of the positive amounts of the valid rows, in minor units'),
            outflowMinor: z.number().int().describe('Sum of the negative amounts of the valid rows, as a positive number in minor units')
        })
        .describe('Money in and money out of the valid rows'),
    model: modelPreviewSchema
});

export const importViewSchema = z.object({
    id: z.string().uuid().describe('Import id'),
    accountId: z.string().uuid().describe('Financial account that received the rows'),
    accountName: z.string().describe('Name of that account'),
    format: storedFormatSchema.describe('Format of the file; `model` when a PDF or an image was read by the language model'),
    channel: z
        .enum(['upload', 'email'])
        .describe('How the file reached the Vera: `upload` when sent on the screen or in the chat, `email` when it came by e-mail'),
    fileName: z.string().describe('Base name of the uploaded file'),
    rows: z.number().int().describe('Valid rows of the file'),
    inserted: z.number().int().describe('Rows that became new transactions'),
    duplicates: z
        .number()
        .int()
        .describe('Rows that were already there, from this file, another file or the bank connection, including updated transactions'),
    rejected: z.number().int().describe('Rows that could not be read'),
    periodStart: z.string().nullable().describe('Oldest transaction date, YYYY-MM-DD'),
    periodEnd: z.string().nullable().describe('Newest transaction date, YYYY-MM-DD'),
    status: z.enum(IMPORT_STATUS_VALUES).describe('`undone` imports had their rows removed; `failed` ones were rolled back'),
    createdAt: z.string().datetime().describe('Creation instant, ISO 8601 UTC')
});

const similarTransactionSchema = z.object({
    transactionId: z.string().uuid().describe('Id of the transaction saved by this import (not discarded)'),
    existingTransactionId: z.string().uuid().describe('Id of the existing transaction in the account that looks similar'),
    date: z.string().describe('Date of the imported transaction, YYYY-MM-DD'),
    amountMinor: z.number().int().describe('Signed amount in minor units; negative is an outflow'),
    description: z.string().describe('Description of the imported transaction'),
    existingDate: z.string().describe('Date of the existing similar transaction, YYYY-MM-DD'),
    existingDescription: z.string().describe('Description of the existing similar transaction')
});

export const importCommitSchema = importViewSchema.extend({
    monthCounts: z
        .record(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), z.number().int().positive())
        .describe('Valid file rows by calendar month (YYYY-MM), including rows already present in the account'),
    updated: z
        .number()
        .int()
        .nonnegative()
        .describe(
            'Existing transactions whose amount, date, description or category changed in this import. Already included in `duplicates`.'
        ),
    rejections: z.array(rejectionSchema).max(MAX_REJECTION_EXAMPLES).describe('Up to 20 examples of rejected rows'),
    similar: z
        .array(similarTransactionSchema)
        .describe('Transactions kept by this import that match an existing transaction in value and date with a different description')
});

export const importListSchema = z.object({
    data: z.array(importViewSchema).describe('Imports of the page, newest first'),
    pagination: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        totalRecords: z.number().int(),
        totalPages: z.number().int()
    })
});

export const importRemovedSchema = z.object({
    removed: z.number().int().describe('Transactions removed from the account; rows absorbed by the bank connection stay'),
    restored: z
        .number()
        .int()
        .describe('Existing transactions restored to their values before this import, or handed over with another active import data'),
    skipped: z
        .array(z.string().uuid())
        .describe('Ids of transactions altered by this import that stayed as they are because another action changed them afterwards')
});

export function multipartBodyOf(schema: ZodTypeAny): Record<string, unknown> {
    const base: Record<string, unknown> = zodToOpenAPI(schema) as Record<string, unknown>;
    const properties: Record<string, unknown> = (base['properties'] ?? {}) as Record<string, unknown>;
    const required: string[] = (base['required'] ?? []) as string[];
    return {
        ...base,
        properties: { file: { type: 'string', format: 'binary', description: 'The statement file, up to 5 MB' }, ...properties },
        required: ['file', ...required]
    };
}

export class PreviewBodyDto extends createZodDto(previewBodySchema) {}
export class CommitBodyDto extends createZodDto(commitBodySchema) {}
export class ModelCommitBodyDto extends createZodDto(modelCommitBodySchema) {}
export class ImportIdParamsDto extends createZodDto(importIdParamsSchema) {}
export class ImportListQueryDto extends createZodDto(importListQuerySchema) {}

import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    Post,
    Query,
    UploadedFile,
    UseGuards,
    UseInterceptors
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { RateLimit, RateLimitSubject } from '../../../../core/throttle/rate-limit.decorator';
import { Page } from '../../../../shared/pagination/pagination.types';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { ImportCommitApplication } from '../../application/import-commit.application';
import { ImportListApplication, UndoImportResult } from '../../application/import-list.application';
import { ImportPreviewApplication } from '../../application/import-preview.application';
import { FileRequiredError } from '../../domain/statement-import.errors';
import {
    IMPORTS_PER_HOUR,
    ImportCommitView,
    ImportPreview,
    ImportSummary,
    ONE_HOUR_SECONDS,
    PREVIEWS_PER_HOUR,
    UploadedStatement
} from '../../domain/statement-import.types';
import {
    CommitBodyDto,
    commitBodySchema,
    importCommitSchema,
    ImportIdParamsDto,
    importListQuerySchema,
    importListSchema,
    ImportListQueryDto,
    importPreviewSchema,
    importRemovedSchema,
    ModelCommitBodyDto,
    modelCommitBodySchema,
    multipartBodyOf,
    PreviewBodyDto,
    previewBodySchema
} from '../../validation/statement-import.schemas';
import { StatementUploadInterceptor } from './statement-upload.interceptor';

const UNAUTHORIZED: string = 'Missing or invalid access token (identity.unauthorized)';
const INVALID: string = 'Invalid fields, missing file or invalid mapping (zod validation details in meta.errors)';
const TOO_LARGE: string = 'The file is larger than 5 MB (imports.file_too_large)';
const IMPORT_ID_PARAM: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Import id' };

const UNAUTHORIZED_EXAMPLE: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const INVALID_EXAMPLE: Record<string, unknown> = { type: 'validation_failed', title: 'ZodValidationException', status: 400 };
const TOO_LARGE_EXAMPLE: Record<string, unknown> = { type: 'imports.file_too_large', title: 'FileTooLargeError', status: 413 };
const THROTTLED_EXAMPLE: Record<string, unknown> = { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 };
const NOT_FOUND_EXAMPLE: Record<string, unknown> = { type: 'imports.import_not_found', title: 'ImportNotFoundError', status: 404 };

const REJECTION_EXAMPLE: Record<string, unknown> = { line: 14, reason: 'invalid_amount' };

const MODEL_CONSENT_EXAMPLE: Record<string, unknown> = {
    type: 'imports.model_confirmation_required',
    title: 'ModelConfirmationRequiredError',
    status: 428,
    meta: {
        sentTo: 'language_model',
        provider: 'vercel',
        includes: ['transaction_descriptions'],
        mayContain: ['merchant_names', 'person_names']
    }
};

const PREVIEW_EXAMPLE: Record<string, unknown> = {
    detectedFormat: 'ofx',
    format: 'ofx',
    fileName: 'vera-qa-nubank-cartao.ofx',
    rows: 6,
    rejected: 0,
    rejections: [],
    periodStart: '2026-09-09',
    periodEnd: '2026-10-01',
    currency: 'BRL',
    sample: [{ date: '2026-09-09', description: 'UBER *TRIP', amountMinor: -3250 }],
    columns: null,
    accountHint: { institution: 'Nubank', numberLast4: '4321' },
    suggestedAccountId: '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e',
    alreadyImportedAt: null,
    totals: { inflowMinor: 0, outflowMinor: 18450 },
    model: null
};

const IMPORT_EXAMPLE: Record<string, unknown> = {
    id: '0199c3a0-5555-7c52-9d0e-3f6a1b2c4d5e',
    accountId: '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e',
    accountName: 'Nubank Cartão',
    format: 'ofx',
    channel: 'upload',
    fileName: 'vera-qa-nubank-cartao.ofx',
    rows: 6,
    inserted: 4,
    duplicates: 2,
    rejected: 0,
    periodStart: '2026-09-09',
    periodEnd: '2026-10-01',
    status: 'completed',
    createdAt: '2026-10-12T10:00:00.000Z'
};

function companyOf(subject: RateLimitSubject): string | null {
    return subject.companyId ?? null;
}

function requireFile(file: UploadedStatement | undefined): UploadedStatement {
    if (file === undefined) {
        throw new FileRequiredError();
    }
    return file;
}

@ApiTags('spending')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('spending/imports')
export class ImportsController {
    public constructor(
        private readonly previews: ImportPreviewApplication,
        private readonly commits: ImportCommitApplication,
        private readonly list: ImportListApplication
    ) {}

    @Post('preview')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @RateLimit({ key: 'statement-preview', limit: PREVIEWS_PER_HOUR, windowSeconds: ONE_HOUR_SECONDS, identify: companyOf })
    @UseInterceptors(StatementUploadInterceptor)
    @ApiOperation({
        summary: 'Preview a bank statement without saving anything',
        description:
            'Detects the format (OFX 1.x or 2.x, Nubank card or account CSV, or a generic CSV), reads the file and returns the period, ' +
            'a sample, the totals in and out, the rows it could not read and the account of the company that matches the file. ' +
            'Nothing is stored: the file is read in memory and discarded, and the confirmed import sends the same file again. A ' +
            'generic CSV sent without `mapping` returns only `columns` and the number of data lines, so the client can ask for the ' +
            'mapping. A PDF or an image (PNG, JPEG, WEBP, HEIC) is read by the language model only with `modelConsent=true`: the text ' +
            'of a PDF goes with the holder name, documents and account numbers masked, the transaction descriptions go as printed, ' +
            'and the cost counts in the AI limit of the account. The reading is kept for 30 minutes and returned in `model` with ' +
            'every transaction, to be checked and saved with POST /spending/imports/model; sending the same file again in that time ' +
            'returns the same reading without calling the model.'
    })
    @ApiConsumes('multipart/form-data')
    @ApiBody({ schema: multipartBodyOf(previewBodySchema) })
    @ApiZodResponse({
        status: 200,
        description: 'What the file holds and what would happen',
        schema: importPreviewSchema,
        example: PREVIEW_EXAMPLE
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({ status: 413, description: TOO_LARGE, example: TOO_LARGE_EXAMPLE })
    @ApiProblemResponse({
        status: 422,
        description:
            'Not a statement (imports.unsupported_format), no valid rows or broken structure (imports.invalid_file, meta.reason), ' +
            'more than 10,000 rows (imports.too_many_rows). For a PDF or an image: the model read no transaction or answered out of ' +
            'the schema (imports.model_unreadable, meta.reason no_transactions or invalid_response; ask for another file), a damaged ' +
            'or too heavy file (file.unreadable) or a scanned PDF with more than 10 pages (file.too_many_pages)',
        example: { type: 'imports.model_unreadable', title: 'ModelUnreadableError', status: 422, meta: { reason: 'no_transactions' } }
    })
    @ApiProblemResponse({
        status: 428,
        description:
            'A PDF or an image sent without `modelConsent=true` (imports.model_confirmation_required). Nothing was sent to the model; ' +
            'meta says that the transaction descriptions go with the file and may hold names of stores and people',
        example: MODEL_CONSENT_EXAMPLE
    })
    @ApiProblemResponse({
        status: 429,
        description:
            'More than 60 previews in an hour for the company, more than 30 model readings in an hour (core.too_many_attempts) or ' +
            'the monthly AI limit of the account reached (usage.cap_reached)',
        example: THROTTLED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 503,
        description: 'No language model is configured: a PDF or an image cannot be read (imports.model_unavailable)',
        example: { type: 'imports.model_unavailable', title: 'ModelUnavailableError', status: 503 }
    })
    public async preview(@UploadedFile() file: UploadedStatement | undefined, @Body() body: PreviewBodyDto): Promise<ImportPreview> {
        return this.previews.preview(requireFile(file), body);
    }

    @Post()
    @RequiresRole('editor')
    @RateLimit({ key: 'statement-import', limit: IMPORTS_PER_HOUR, windowSeconds: ONE_HOUR_SECONDS, identify: companyOf })
    @UseInterceptors(StatementUploadInterceptor)
    @ApiOperation({
        summary: 'Import a bank statement',
        description:
            'Saves the transactions of the file in an existing account (`accountId`), in a new one (`newAccountName` and ' +
            '`newAccountKind`), or in the account identified by the file when account fields are omitted (creating one when none ' +
            'matches, or returning `imports.account_selection_required` when more than one account could receive it). The same ' +
            'transaction already saved from this file, from another file (OFX, CSV or model) or from the bank connection (same ' +
            'account, same amount, within one day) counts in `duplicates` and is not created again; ambiguous matches with a ' +
            'different description are kept and returned in `similar`. The import is one batch that `DELETE /spending/imports/{id}` ' +
            'undoes. With `replacesImportId`, undo and import of the same file succeed or fail together. Only an import ' +
            'whose transactions are unchanged and can all be removed can be replaced.'
    })
    @ApiConsumes('multipart/form-data')
    @ApiBody({ schema: multipartBodyOf(commitBodySchema) })
    @ApiZodResponse({
        status: 201,
        description: 'The import with its counters, up to 20 rejected rows and all similar rows kept for review',
        schema: importCommitSchema,
        example: {
            ...IMPORT_EXAMPLE,
            updated: 1,
            monthCounts: { '2026-09': 5, '2026-10': 1 },
            rejections: [REJECTION_EXAMPLE],
            similar: []
        }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 404,
        description: 'Unknown account (transactions.account_not_found) or import (imports.import_not_found) in this company',
        example: { type: 'transactions.account_not_found', title: 'AccountNotFoundError', status: 404 }
    })
    @ApiProblemResponse({
        status: 409,
        description: 'Different file, inactive import or transactions edited, shared or otherwise not removable (imports.replace_conflict)',
        example: { type: 'imports.replace_conflict', title: 'ImportReplaceConflictError', status: 409 }
    })
    @ApiProblemResponse({ status: 413, description: TOO_LARGE, example: TOO_LARGE_EXAMPLE })
    @ApiProblemResponse({
        status: 422,
        description:
            'Same errors as the preview, plus a generic CSV without mapping (imports.mapping_required), more than one possible ' +
            'account when no account was sent (imports.account_selection_required, meta.candidates), a file currency that differs ' +
            'from the account (imports.currency_mismatch) and the transaction limit (transactions.limit_reached)',
        example: { type: 'imports.currency_mismatch', title: 'CurrencyMismatchError', status: 422 }
    })
    @ApiProblemResponse({ status: 429, description: 'More than 20 imports in an hour for the company', example: THROTTLED_EXAMPLE })
    public async commit(@UploadedFile() file: UploadedStatement | undefined, @Body() body: CommitBodyDto): Promise<ImportCommitView> {
        return this.commits.commit(requireFile(file), body);
    }

    @Post('model')
    @RequiresRole('editor')
    @RateLimit({ key: 'statement-import', limit: IMPORTS_PER_HOUR, windowSeconds: ONE_HOUR_SECONDS, identify: companyOf })
    @ApiOperation({
        summary: 'Save a statement read by the language model',
        description:
            'Saves the transactions of a PDF or image preview (`previewId`) in an existing account (`accountId`), in a new one ' +
            '(`newAccountName` and `newAccountKind`), or in the account identified by the reading when account fields are omitted ' +
            '(returning `imports.account_selection_required` without consuming the preview when more than one account could receive ' +
            'it). Duplicates across OFX, CSV, model and bank connection are not created again, ambiguous rows stay and return in ' +
            '`similar`, and `DELETE /spending/imports/{id}` undoes the batch. The model is not called again; the preview is used once.'
    })
    @ApiZodBody(modelCommitBodySchema)
    @ApiZodResponse({
        status: 201,
        description: 'The import with its counters, up to 20 rejected rows and all similar rows kept for review',
        schema: importCommitSchema,
        example: {
            ...IMPORT_EXAMPLE,
            updated: 0,
            monthCounts: { '2026-09': 5, '2026-10': 1 },
            format: 'model',
            fileName: 'extrato-outubro.pdf',
            rejections: [],
            similar: []
        }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 404,
        description: 'The account does not exist in this company (transactions.account_not_found)',
        example: { type: 'transactions.account_not_found', title: 'AccountNotFoundError', status: 404 }
    })
    @ApiProblemResponse({
        status: 410,
        description: 'The preview expired, was already saved or belongs to another company (imports.preview_expired): send the file again',
        example: { type: 'imports.preview_expired', title: 'PreviewExpiredError', status: 410 }
    })
    @ApiProblemResponse({
        status: 422,
        description:
            'More than one possible account when no account was sent (imports.account_selection_required, meta.candidates), the ' +
            'currency read differs from the account (imports.currency_mismatch) or the transaction limit (transactions.limit_reached)',
        example: { type: 'imports.currency_mismatch', title: 'CurrencyMismatchError', status: 422 }
    })
    @ApiProblemResponse({ status: 429, description: 'More than 20 imports in an hour for the company', example: THROTTLED_EXAMPLE })
    public async commitModel(@Body() body: ModelCommitBodyDto): Promise<ImportCommitView> {
        return this.commits.commitPreview(body);
    }

    @Get()
    @ApiOperation({
        summary: 'List the imports of the company',
        description: 'Newest first. The sample rows and the file content are not part of the list.'
    })
    @ApiZodQuery(importListQuerySchema)
    @ApiZodResponse({
        status: 200,
        description: 'Page of imports',
        schema: importListSchema,
        example: { data: [IMPORT_EXAMPLE], pagination: { page: 1, pageSize: 50, totalRecords: 1, totalPages: 1 } }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    public async listImports(@Query() query: ImportListQueryDto): Promise<Page<ImportSummary>> {
        return this.list.list(query.page, query.pageSize);
    }

    @Delete(':id')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Undo an import',
        description:
            'Removes the transactions created only by this import and restores existing transactions altered by it to their previous ' +
            'values. Rows also brought by another active import stay with that import data; rows from a bank connection or recorded by ' +
            'hand are never removed. A category corrected by the user on a transaction from another import is preserved. Rows whose ' +
            'values were changed afterwards by another action are kept and listed in `skipped`. Undoing an import already undone ' +
            'changes nothing.'
    })
    @ApiParam(IMPORT_ID_PARAM)
    @ApiZodResponse({
        status: 200,
        description: 'How many transactions were removed or restored, and which altered transactions were skipped',
        schema: importRemovedSchema,
        example: { removed: 4, restored: 1, skipped: [] }
    })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 404,
        description: 'The import does not exist in this company (imports.import_not_found)',
        example: NOT_FOUND_EXAMPLE
    })
    public async undo(@Param() params: ImportIdParamsDto): Promise<UndoImportResult> {
        return this.list.undo(params.id);
    }
}

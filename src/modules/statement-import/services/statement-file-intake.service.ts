import { Injectable } from '@nestjs/common';
import { isGatewayPrivacyRefusal } from '../../../core/llm/llm.errors';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { AppError } from '../../../shared/errors/app.error';
import { IMPORT_CHANNELS, ImportChannel, TransactionImportService } from '../../transactions/services/transaction-import.service';
import { detectFormat } from '../domain/format-detector';
import { statementOfReading } from '../domain/model-reading';
import { OpenModelPreview, StatementImportPreviewDomain } from '../domain/statement-import-preview.domain';
import {
    AccountSuggestionRequest,
    IMPORT_FORMAT_VALUES,
    IMPORT_FORMATS,
    ImportCommitView,
    ImportFormat,
    ImportPreview,
    NewAccountKind,
    SampleRow,
    StoredImportFormat,
    UploadedStatement
} from '../domain/statement-import.types';
import { decodeStatement } from '../domain/text-decoding';
import { AccountChoice, StatementCommitService } from './statement-commit.service';
import { StatementModelPreviewService } from './statement-model-preview.service';
import { ReviewPreview, StatementPreviewService } from './statement-preview.service';

export type { AccountHint } from '../domain/statement-import.types';
export type { AccountSuggestionRequest, ImportChannel, UploadedStatement };
export { IMPORT_CHANNELS };
export { ModelConfirmationRequiredError } from '../domain/statement-import.errors';

export type StatementFileFormat = 'ofx' | 'bank_csv';

export interface StatementImported {
    readonly importId: string;
    readonly accountId: string;
    readonly accountName: string;
    readonly inserted: number;
    readonly duplicates: number;
    readonly uncategorized: number;
    readonly periodStart: string | null;
    readonly periodEnd: string | null;
}

export interface StatementReading {
    readonly previewId: string;
    readonly expiresAt: string;
    readonly transactions: number;
    readonly periodStart: string | null;
    readonly periodEnd: string | null;
    readonly currency: string;
    readonly inflowMinor: number;
    readonly outflowMinor: number;
    readonly pagesNotRead: number;
    readonly suggestedAccountId: string | null;
    readonly institution: string | null;
    readonly numberLast4: string | null;
    readonly alreadyImportedAt: string | null;
    readonly uncategorized: number | null;
    readonly sample: readonly SampleRow[];
}

export interface StatementFileReview {
    readonly transactions: number;
    readonly periodStart: string | null;
    readonly periodEnd: string | null;
    readonly currency: string;
    readonly inflowMinor: number;
    readonly outflowMinor: number;
    readonly suggestedAccountId: string | null;
    readonly institution: string | null;
    readonly numberLast4: string | null;
    readonly accountKind: NewAccountKind | null;
    readonly alreadyImportedAt: string | null;
    readonly uncategorized: number;
}

export type StatementReviewOutcome =
    | { readonly kind: 'read'; readonly review: StatementFileReview }
    | { readonly kind: 'unreadable'; readonly reason: string; readonly detail: string | null };

export type StatementFileOutcome =
    | { readonly kind: 'imported'; readonly imported: StatementImported }
    | { readonly kind: 'read'; readonly reading: StatementReading }
    | { readonly kind: 'unreadable'; readonly reason: string };

export type StatementModelOutcome =
    | { readonly kind: 'read'; readonly reading: StatementReading }
    | { readonly kind: 'unreadable'; readonly reason: string; readonly detail: string | null }
    | { readonly kind: 'unavailable' };

export interface StatementTarget {
    readonly accountId: string | null;
    readonly accountName: string | null;
}

const DEFAULT_CURRENCY: string = 'BRL';
const MODEL_UNAVAILABLE_CODE: string = 'imports.model_unavailable';

const UNREADABLE_CODES: ReadonlySet<string> = new Set([
    'imports.unsupported_format',
    'imports.invalid_file',
    'imports.too_many_rows',
    'imports.file_too_large',
    'imports.mapping_required',
    'imports.model_unreadable',
    'file.too_many_pages',
    'file.unreadable'
]);

function isUnreadable(error: unknown): error is AppError {
    return error instanceof AppError && UNREADABLE_CODES.has(error.code);
}

function detailOf(error: AppError): string | null {
    const reason: unknown = error.meta?.['reason'];
    return typeof reason === 'string' ? reason : null;
}

function isImportFormat(format: StoredImportFormat): format is ImportFormat {
    return (IMPORT_FORMAT_VALUES as readonly string[]).includes(format);
}

function reviewOf(review: ReviewPreview): StatementFileReview {
    const preview: ImportPreview = review.preview;
    return {
        transactions: preview.rows,
        periodStart: preview.periodStart,
        periodEnd: preview.periodEnd,
        currency: preview.currency ?? DEFAULT_CURRENCY,
        inflowMinor: preview.totals.inflowMinor,
        outflowMinor: preview.totals.outflowMinor,
        suggestedAccountId: preview.suggestedAccountId,
        institution: preview.accountHint?.institution ?? null,
        numberLast4: preview.accountHint?.numberLast4 ?? null,
        accountKind: review.accountKind,
        alreadyImportedAt: preview.alreadyImportedAt,
        uncategorized: review.uncategorized
    };
}

function readingOf(preview: ImportPreview, previewId: string, expiresAt: string, pagesNotRead: number): StatementReading {
    return {
        previewId,
        expiresAt,
        transactions: preview.rows,
        periodStart: preview.periodStart,
        periodEnd: preview.periodEnd,
        currency: preview.currency ?? DEFAULT_CURRENCY,
        inflowMinor: preview.totals.inflowMinor,
        outflowMinor: preview.totals.outflowMinor,
        pagesNotRead,
        suggestedAccountId: preview.suggestedAccountId,
        institution: preview.accountHint?.institution ?? null,
        numberLast4: preview.accountHint?.numberLast4 ?? null,
        alreadyImportedAt: preview.alreadyImportedAt,
        uncategorized: null,
        sample: preview.sample
    };
}

function choiceOf(target: StatementTarget, institution: string | null): AccountChoice {
    if (target.accountId !== null) {
        return { accountId: target.accountId };
    }
    const newAccountName: string | undefined = target.accountName ?? institution ?? undefined;
    return {
        newAccountName,
        newAccountKind: newAccountName === undefined ? 'other' : undefined,
        newAccountInstitution: institution ?? target.accountName ?? undefined
    };
}

@Injectable()
export class StatementFileIntakeService {
    public constructor(
        private readonly previews: StatementPreviewService,
        private readonly models: StatementModelPreviewService,
        private readonly commits: StatementCommitService,
        private readonly previewDomain: StatementImportPreviewDomain,
        private readonly imports: TransactionImportService,
        private readonly consent: AiConsentService
    ) {}

    public formatOf(bytes: Buffer): StatementFileFormat | null {
        const format: ImportFormat | null = detectFormat(decodeStatement(bytes));
        if (format === null) {
            return null;
        }
        return format === IMPORT_FORMATS.ofx ? 'ofx' : 'bank_csv';
    }

    public async read(
        upload: UploadedStatement,
        modelConsent: boolean | undefined,
        accountName: string | null
    ): Promise<StatementFileOutcome> {
        try {
            return await this.readOrImport(upload, modelConsent, accountName);
        } catch (error: unknown) {
            if (isUnreadable(error)) {
                return { kind: 'unreadable', reason: error.code };
            }
            throw error;
        }
    }

    public acceptsForModel(bytes: Buffer): boolean {
        return this.models.accepts(bytes);
    }

    public async readFile(upload: UploadedStatement): Promise<StatementReviewOutcome> {
        try {
            return { kind: 'read', review: reviewOf(await this.previews.previewForReview(upload)) };
        } catch (error: unknown) {
            if (isUnreadable(error)) {
                return { kind: 'unreadable', reason: error.code, detail: detailOf(error) };
            }
            throw error;
        }
    }

    public async commitFile(upload: UploadedStatement, target: StatementTarget, channel: ImportChannel): Promise<StatementImported> {
        const preview: ImportPreview = await this.previews.preview(upload, { modelConsent: false });
        return this.importText(upload, preview, target, channel);
    }

    public async readWithModel(upload: UploadedStatement, keepUntil: Date): Promise<StatementModelOutcome> {
        try {
            const preview: ImportPreview = await this.models.preview(upload, () => this.consent.isGranted(), keepUntil);
            return { kind: 'read', reading: await this.withUncategorized(this.modelReadingOf(preview)) };
        } catch (error: unknown) {
            if (isGatewayPrivacyRefusal(error)) {
                return { kind: 'unavailable' };
            }
            if (error instanceof AppError && error.code === MODEL_UNAVAILABLE_CODE) {
                return { kind: 'unavailable' };
            }
            if (isUnreadable(error)) {
                return { kind: 'unreadable', reason: error.code, detail: detailOf(error) };
            }
            throw error;
        }
    }

    public async suggestAccounts(requests: readonly AccountSuggestionRequest[]): Promise<(string | null)[]> {
        return this.previews.suggestAccounts(requests);
    }

    public async isOpen(previewId: string): Promise<boolean> {
        return (await this.previewDomain.findOpen(previewId)) !== null;
    }

    public async commitReading(previewId: string, target: StatementTarget, channel: ImportChannel): Promise<StatementImported> {
        const view: ImportCommitView = await this.commits.commitPreview({ previewId, ...choiceOf(target, null) }, channel);
        return this.importedOf(view);
    }

    private async withUncategorized(reading: StatementReading): Promise<StatementReading> {
        const open: OpenModelPreview = await this.previewDomain.requireOpen(reading.previewId);
        const uncategorized: number = await this.previews.uncategorizedOf(statementOfReading(open.reading).rows, reading.currency);
        return { ...reading, uncategorized };
    }

    private modelReadingOf(preview: ImportPreview): StatementReading {
        if (preview.model === null) {
            throw new Error('a model preview came back without its model reading');
        }
        return readingOf(preview, preview.model.previewId, preview.model.expiresAt, preview.model.pagesNotRead.length);
    }

    private async readOrImport(
        upload: UploadedStatement,
        modelConsent: boolean | undefined,
        accountName: string | null
    ): Promise<StatementFileOutcome> {
        const preview: ImportPreview = await this.previews.preview(upload, { modelConsent });
        if (preview.model !== null) {
            const reading: StatementReading = readingOf(
                preview,
                preview.model.previewId,
                preview.model.expiresAt,
                preview.model.pagesNotRead.length
            );
            return { kind: 'read', reading };
        }
        const target: StatementTarget = { accountId: preview.suggestedAccountId, accountName };
        return { kind: 'imported', imported: await this.importText(upload, preview, target, IMPORT_CHANNELS.upload) };
    }

    private async importText(
        upload: UploadedStatement,
        preview: ImportPreview,
        target: StatementTarget,
        channel: ImportChannel
    ): Promise<StatementImported> {
        const format: StoredImportFormat = preview.detectedFormat;
        const chosen: ImportFormat = isImportFormat(format) ? format : IMPORT_FORMATS.csvGeneric;
        const view: ImportCommitView = await this.commits.commit(
            upload,
            { format: chosen, ...choiceOf(target, preview.accountHint?.institution ?? null) },
            channel
        );
        return this.importedOf(view);
    }

    private async importedOf(view: ImportCommitView): Promise<StatementImported> {
        return {
            importId: view.id,
            accountId: view.accountId,
            accountName: view.accountName,
            inserted: view.inserted,
            duplicates: view.duplicates,
            uncategorized: await this.imports.countUncategorizedOutgoing(view.id),
            periodStart: view.periodStart,
            periodEnd: view.periodEnd
        };
    }
}

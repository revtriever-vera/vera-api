import { Injectable } from '@nestjs/common';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { suggestAccount } from '../domain/account-suggestion';
import { sanitizeFileName } from '../domain/file-name';
import { buildPreview } from '../domain/preview-builder';
import { MappingRequiredError } from '../domain/statement-import.errors';
import {
    AccountSuggestionRequest,
    CsvMapping,
    DEFAULT_CURRENCY,
    ImportFormat,
    ImportPreview,
    NewAccountKind,
    ParsedRow,
    UploadedStatement
} from '../domain/statement-import.types';
import { TransactionIngestionService } from '../../transactions/services/transaction-ingestion.service';
import { FinancialAccountService, FinancialAccount } from '../../transactions/services/financial-account.service';
import { ImportView, TransactionImportService } from '../../transactions/services/transaction-import.service';
import { ParsedFile, StatementParserService } from './statement-parser.service';
import { StatementImportLogService } from './statement-import-log.service';
import { StatementImportMetricsService } from './statement-import-metrics.service';
import { StatementModelPreviewService } from './statement-model-preview.service';

export type { AccountSuggestionRequest };

export interface ReviewPreview {
    readonly preview: ImportPreview;
    readonly accountKind: NewAccountKind | null;
    readonly uncategorized: number;
}

const PREVIEW_ACCOUNT_ID: string = 'preview';

interface ParsedPreview {
    readonly preview: ImportPreview;
    readonly file: ParsedFile;
}

export interface PreviewInput {
    readonly format?: ImportFormat;
    readonly mapping?: CsvMapping;
    readonly modelConsent?: boolean;
}

@Injectable()
export class StatementPreviewService {
    public constructor(
        private readonly parser: StatementParserService,
        private readonly imports: TransactionImportService,
        private readonly accounts: FinancialAccountService,
        private readonly models: StatementModelPreviewService,
        private readonly ingestion: TransactionIngestionService,
        private readonly logs: StatementImportLogService,
        private readonly metrics: StatementImportMetricsService,
        private readonly consent: AiConsentService
    ) {}

    public async preview(upload: UploadedStatement, input: PreviewInput): Promise<ImportPreview> {
        if (this.models.accepts(upload.buffer)) {
            return this.models.preview(upload, this.consent.fileCheck(input.modelConsent), null);
        }
        return this.previewText(upload, input);
    }

    public async expire(previewId: string): Promise<void> {
        await this.models.expire(previewId);
    }

    public async previewForReview(upload: UploadedStatement): Promise<ReviewPreview> {
        const parsed: ParsedPreview = await this.parsedPreview(upload, {});
        if (parsed.file.statement.pendingMappingRecords !== null) {
            throw new MappingRequiredError();
        }
        const currency: string = parsed.file.statement.currency ?? DEFAULT_CURRENCY;
        return {
            preview: parsed.preview,
            accountKind: parsed.file.statement.accountKind,
            uncategorized: await this.uncategorizedOf(parsed.file.statement.rows, currency)
        };
    }

    public async suggestAccounts(requests: readonly AccountSuggestionRequest[]): Promise<(string | null)[]> {
        if (requests.length === 0) {
            return [];
        }
        const accounts: FinancialAccount[] = await this.accounts.list();
        return requests.map((request: AccountSuggestionRequest): string | null => suggestAccount(request.hint, accounts, request.kind));
    }

    public async uncategorizedOf(rows: readonly ParsedRow[], currency: string): Promise<number> {
        return this.ingestion.countUncategorizedOutgoing(this.parser.toIncoming(rows, PREVIEW_ACCOUNT_ID, currency));
    }

    private async previewText(upload: UploadedStatement, input: PreviewInput): Promise<ImportPreview> {
        return (await this.parsedPreview(upload, input)).preview;
    }

    private async parsedPreview(upload: UploadedStatement, input: PreviewInput): Promise<ParsedPreview> {
        const startedAt: number = Date.now();
        const file: ParsedFile = this.parser.parse(upload.buffer, { format: input.format, mapping: input.mapping, currency: null });
        const previous: ImportView | null = await this.imports.findCompletedByHash(file.sha256);
        const preview: ImportPreview = buildPreview(file.statement, {
            detectedFormat: file.detectedFormat,
            fileName: sanitizeFileName(upload.originalname),
            suggestedAccountId: await this.suggestion(file),
            alreadyImportedAt: previous?.createdAt ?? null,
            model: null
        });
        this.logs.record('previewed', {
            format: preview.format,
            rows: preview.rows,
            rejected: preview.rejected,
            durationMs: Date.now() - startedAt,
            sizeBytes: file.sizeBytes
        });
        this.metrics.imported(preview.format, 'previewed');
        return { preview, file };
    }

    private async suggestion(file: ParsedFile): Promise<string | null> {
        if (file.statement.accountHint === null) {
            return null;
        }
        return (await this.suggestAccounts([{ hint: file.statement.accountHint, kind: file.statement.accountKind }]))[0] ?? null;
    }
}

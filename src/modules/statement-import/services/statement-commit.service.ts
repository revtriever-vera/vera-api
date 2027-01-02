import { Injectable } from '@nestjs/common';
import { AccountResolution, resolveAccount, toAccountOption } from '../domain/account-resolution';
import { sanitizeFileName } from '../domain/file-name';
import { toImportSummary } from '../domain/import-summary';
import { statementOfReading } from '../domain/model-reading';
import { PeriodBounds, periodOf } from '../domain/preview-builder';
import { OpenModelPreview, StatementImportPreviewDomain } from '../domain/statement-import-preview.domain';
import { AccountSelectionRequiredError, CurrencyMismatchError, MappingRequiredError } from '../domain/statement-import.errors';
import {
    AccountHint,
    AccountOption,
    CsvMapping,
    DEFAULT_CURRENCY,
    IMPORT_FORMATS,
    ImportCommitView,
    ImportFormat,
    MAX_REJECTION_EXAMPLES,
    MAX_SIMILAR_EXAMPLES,
    MODEL_FORMAT,
    NewAccountKind,
    ParsedRow,
    ParsedStatement,
    StoredImportFormat,
    UploadedStatement
} from '../domain/statement-import.types';
import { FinancialAccount, FinancialAccountService } from '../../transactions/services/financial-account.service';
import { IngestionBatch, IngestionResult, TransactionIngestionService } from '../../transactions/services/transaction-ingestion.service';
import { ImportChannel, ImportView, TransactionImportService } from '../../transactions/services/transaction-import.service';
import { StatementImportLogService } from './statement-import-log.service';
import { StatementImportMetricsService } from './statement-import-metrics.service';
import { ParsedFile, StatementParserService } from './statement-parser.service';

export interface AccountChoice {
    readonly accountId?: string;
    readonly newAccountName?: string;
    readonly newAccountKind?: NewAccountKind;
    readonly newAccountInstitution?: string;
}

export interface CommitInput extends AccountChoice {
    readonly format?: ImportFormat;
    readonly mapping?: CsvMapping;
}

export interface ModelCommitInput extends AccountChoice {
    readonly previewId: string;
}

interface Target {
    readonly account: FinancialAccount;
    readonly created: boolean;
}

interface ResolvedUpload {
    readonly file: ParsedFile;
    readonly existing: FinancialAccount | null;
}

interface Batch {
    readonly statement: ParsedStatement;
    readonly format: StoredImportFormat;
    readonly channel: ImportChannel;
    readonly fileName: string;
    readonly sha256: string;
    readonly sizeBytes: number | undefined;
}

type AccountChoiceMode = 'existing' | 'create' | 'auto';

const DEFAULT_ACCOUNT_NAME: string = 'Conta do extrato';

function choiceModeOf(input: AccountChoice): AccountChoiceMode {
    if (input.accountId !== undefined) {
        return 'existing';
    }
    if (input.newAccountName !== undefined || input.newAccountKind !== undefined) {
        return 'create';
    }
    return 'auto';
}

function newAccountNameOf(input: AccountChoice, hint: AccountHint | null): string {
    return input.newAccountName ?? hint?.institution ?? DEFAULT_ACCOUNT_NAME;
}

function sourceOf(format: StoredImportFormat): IngestionBatch['source'] {
    if (format === MODEL_FORMAT) {
        return 'model';
    }
    return format === IMPORT_FORMATS.ofx ? 'ofx' : 'csv';
}

@Injectable()
export class StatementCommitService {
    public constructor(
        private readonly parser: StatementParserService,
        private readonly imports: TransactionImportService,
        private readonly ingestion: TransactionIngestionService,
        private readonly accounts: FinancialAccountService,
        private readonly previews: StatementImportPreviewDomain,
        private readonly logs: StatementImportLogService,
        private readonly metrics: StatementImportMetricsService
    ) {}

    public async commit(upload: UploadedStatement, input: CommitInput, channel: ImportChannel): Promise<ImportCommitView> {
        const startedAt: number = Date.now();
        const resolved: ResolvedUpload = await this.prepareUpload(upload, input);
        const batch: Batch = {
            statement: resolved.file.statement,
            format: input.format ?? resolved.file.detectedFormat,
            channel,
            fileName: sanitizeFileName(upload.originalname),
            sha256: resolved.file.sha256,
            sizeBytes: resolved.file.sizeBytes
        };
        return this.save(batch, input, resolved.existing, startedAt);
    }

    public async commitPreview(input: ModelCommitInput, channel: ImportChannel): Promise<ImportCommitView> {
        const startedAt: number = Date.now();
        const explicit: FinancialAccount | null = await this.explicitExistingOf(input);
        const open: OpenModelPreview = await this.previews.requireOpen(input.previewId);
        const statement: ParsedStatement = statementOfReading(open.reading);
        const existing: FinancialAccount | null = explicit ?? (await this.resolveExisting(statement, input));
        const batch: Batch = {
            statement,
            format: MODEL_FORMAT,
            channel,
            fileName: open.preview.fileName,
            sha256: open.preview.fileSha256,
            sizeBytes: undefined
        };
        this.assertReady(batch.statement, existing);
        await this.previews.consume(input.previewId);
        return this.save(batch, input, existing, startedAt);
    }

    private async explicitExistingOf(input: AccountChoice): Promise<FinancialAccount | null> {
        return input.accountId === undefined ? null : this.accounts.requireById(input.accountId);
    }

    private parseUpload(upload: UploadedStatement, input: CommitInput, currency: string | null): ParsedFile {
        return this.parser.parse(upload.buffer, { format: input.format, mapping: input.mapping, currency });
    }

    private async prepareUpload(upload: UploadedStatement, input: CommitInput): Promise<ResolvedUpload> {
        const explicit: FinancialAccount | null = await this.explicitExistingOf(input);
        const initial: ParsedFile = this.parseUpload(upload, input, explicit?.currency ?? null);
        if (explicit !== null) {
            return { file: initial, existing: explicit };
        }
        this.assertReady(initial.statement, null);
        const existing: FinancialAccount | null = await this.resolveExisting(initial.statement, input);
        if (existing === null || initial.statement.currency !== null || existing.currency === DEFAULT_CURRENCY) {
            return { file: initial, existing };
        }
        return { file: this.parseUpload(upload, input, existing.currency), existing };
    }

    private async resolveExisting(statement: ParsedStatement, input: AccountChoice): Promise<FinancialAccount | null> {
        if (choiceModeOf(input) !== 'auto') {
            return null;
        }
        const accounts: FinancialAccount[] = await this.accounts.list();
        const resolution: AccountResolution<FinancialAccount> = resolveAccount(
            statement.accountHint,
            statement.accountKind,
            statement.currency,
            accounts
        );
        if (resolution.kind === 'ambiguous') {
            throw new AccountSelectionRequiredError(
                resolution.candidates.map((account: FinancialAccount): AccountOption => toAccountOption(account))
            );
        }
        return resolution.kind === 'existing' ? resolution.account : null;
    }

    private async save(
        batch: Batch,
        input: AccountChoice,
        existing: FinancialAccount | null,
        startedAt: number
    ): Promise<ImportCommitView> {
        this.assertReady(batch.statement, existing);
        const target: Target = existing === null ? await this.createTarget(input, batch.statement) : { account: existing, created: false };
        try {
            const view: ImportCommitView = await this.run(target.account, batch);
            this.report(batch, view, startedAt);
            return view;
        } catch (error) {
            await this.discardNewAccount(target);
            this.logs.record('failed', { format: batch.format, durationMs: Date.now() - startedAt, sizeBytes: batch.sizeBytes });
            this.metrics.imported(batch.format, 'failed');
            throw error;
        }
    }

    private assertReady(statement: ParsedStatement, existing: FinancialAccount | null): void {
        if (statement.pendingMappingRecords !== null) {
            throw new MappingRequiredError();
        }
        const declared: string | null = statement.currency;
        if (existing !== null && declared !== null && declared !== existing.currency) {
            throw new CurrencyMismatchError(declared, existing.currency);
        }
    }

    private async createTarget(input: AccountChoice, statement: ParsedStatement): Promise<Target> {
        const hint: AccountHint | null = statement.accountHint;
        const account: FinancialAccount = await this.accounts.createFileAccount({
            kind: input.newAccountKind ?? statement.accountKind ?? 'other',
            name: newAccountNameOf(input, hint),
            institutionName: input.newAccountInstitution ?? hint?.institution ?? null,
            numberLast4: hint?.numberLast4 ?? null,
            currency: statement.currency ?? DEFAULT_CURRENCY
        });
        return { account, created: true };
    }

    private async run(account: FinancialAccount, batch: Batch): Promise<ImportCommitView> {
        const rows: readonly ParsedRow[] = batch.statement.rows;
        const period: PeriodBounds = periodOf(rows);
        const recorded: ImportView = await this.imports.record({
            accountId: account.id,
            format: batch.format,
            channel: batch.channel,
            fileName: batch.fileName,
            fileSha256: batch.sha256,
            rows: rows.length,
            periodStart: period.start,
            periodEnd: period.end
        });
        try {
            return await this.ingest(account, batch, recorded);
        } catch (error) {
            await this.rollback(recorded.id);
            throw error;
        }
    }

    private async ingest(account: FinancialAccount, batch: Batch, recorded: ImportView): Promise<ImportCommitView> {
        const rows: readonly ParsedRow[] = batch.statement.rows;
        const result: IngestionResult = await this.ingestion.ingest({
            accountId: account.id,
            source: sourceOf(batch.format),
            importId: recorded.id,
            channel: batch.channel,
            items: this.parser.toIncoming(rows, account.id, account.currency)
        });
        const finished: ImportView = await this.imports.finish(recorded.id, {
            inserted: result.inserted,
            duplicates: rows.length - result.inserted - result.rejected,
            rejected: batch.statement.rejections.length + result.rejected
        });
        return {
            ...toImportSummary(finished, account.name),
            rejections: batch.statement.rejections.slice(0, MAX_REJECTION_EXAMPLES),
            similar: result.similar.slice(0, MAX_SIMILAR_EXAMPLES)
        };
    }

    private async rollback(importId: string): Promise<void> {
        try {
            await this.imports.undo(importId);
            await this.imports.finish(importId, { inserted: 0, duplicates: 0, rejected: 0, status: 'failed' });
        } catch (error) {
            this.logs.rollbackFailed(importId, error instanceof Error ? error.name : 'unknown');
        }
    }

    private async discardNewAccount(target: Target): Promise<void> {
        if (!target.created) {
            return;
        }
        try {
            await this.accounts.removeFileAccount(target.account.id);
        } catch (error) {
            this.logs.rollbackFailed(target.account.id, error instanceof Error ? error.name : 'unknown');
        }
    }

    private report(batch: Batch, view: ImportCommitView, startedAt: number): void {
        this.logs.record('committed', {
            importId: view.id,
            format: view.format,
            rows: view.rows,
            inserted: view.inserted,
            duplicates: view.duplicates,
            rejected: view.rejected,
            durationMs: Date.now() - startedAt,
            sizeBytes: batch.sizeBytes
        });
        this.metrics.imported(view.format, 'committed');
        this.metrics.rows(view.format, { inserted: view.inserted, duplicate: view.duplicates, rejected: view.rejected });
    }
}

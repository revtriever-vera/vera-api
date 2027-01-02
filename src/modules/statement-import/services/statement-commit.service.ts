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
    readonly fillLast4: string | null;
}

interface PreparedUpload {
    readonly file: ParsedFile;
    readonly target: Target;
}

type ResolvedAccount = Exclude<AccountResolution<FinancialAccount>, { readonly kind: 'ambiguous' }>;
type ExistingResolution = Extract<AccountResolution<FinancialAccount>, { readonly kind: 'existing' }>;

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
        const prepared: PreparedUpload = await this.prepareUpload(upload, input);
        const batch: Batch = {
            statement: prepared.file.statement,
            format: input.format ?? prepared.file.detectedFormat,
            channel,
            fileName: sanitizeFileName(upload.originalname),
            sha256: prepared.file.sha256,
            sizeBytes: prepared.file.sizeBytes
        };
        return this.save(batch, prepared.target, startedAt);
    }

    public async commitPreview(input: ModelCommitInput, channel: ImportChannel): Promise<ImportCommitView> {
        const startedAt: number = Date.now();
        const explicit: FinancialAccount | null = await this.explicitExistingOf(input);
        const open: OpenModelPreview = await this.previews.requireOpen(input.previewId);
        const statement: ParsedStatement = statementOfReading(open.reading);
        const target: Target = await this.acquirePreviewTarget(explicit, statement, input);
        const batch: Batch = {
            statement,
            format: MODEL_FORMAT,
            channel,
            fileName: open.preview.fileName,
            sha256: open.preview.fileSha256,
            sizeBytes: undefined
        };
        return this.save(batch, target, startedAt);
    }

    private async explicitExistingOf(input: AccountChoice): Promise<FinancialAccount | null> {
        return input.accountId === undefined ? null : this.accounts.requireById(input.accountId);
    }

    private parseUpload(upload: UploadedStatement, input: CommitInput, currency: string | null): ParsedFile {
        return this.parser.parse(upload.buffer, { format: input.format, mapping: input.mapping, currency });
    }

    private async prepareUpload(upload: UploadedStatement, input: CommitInput): Promise<PreparedUpload> {
        const explicit: FinancialAccount | null = await this.explicitExistingOf(input);
        const initial: ParsedFile = this.parseUpload(upload, input, explicit?.currency ?? null);
        if (explicit !== null) {
            this.assertReady(initial.statement, explicit);
            return { file: initial, target: { account: explicit, created: false, fillLast4: null } };
        }
        this.assertReady(initial.statement, null);
        const target: Target = await this.acquireTarget(initial.statement, input, null);
        return { file: this.reparseForCurrency(upload, input, initial, target.account), target };
    }

    private reparseForCurrency(upload: UploadedStatement, input: CommitInput, initial: ParsedFile, account: FinancialAccount): ParsedFile {
        if (initial.statement.currency !== null || account.currency === DEFAULT_CURRENCY) {
            return initial;
        }
        return this.parseUpload(upload, input, account.currency);
    }

    private async acquirePreviewTarget(
        explicit: FinancialAccount | null,
        statement: ParsedStatement,
        input: ModelCommitInput
    ): Promise<Target> {
        if (explicit !== null) {
            this.assertReady(statement, explicit);
            await this.previews.consume(input.previewId);
            return { account: explicit, created: false, fillLast4: null };
        }
        this.assertReady(statement, null);
        return this.acquireTarget(statement, input, input.previewId);
    }

    private async acquireTarget(statement: ParsedStatement, input: AccountChoice, previewId: string | null): Promise<Target> {
        return this.accounts.withAccountLock((): Promise<Target> => this.resolveLockedTarget(statement, input, previewId));
    }

    private async resolveLockedTarget(statement: ParsedStatement, input: AccountChoice, previewId: string | null): Promise<Target> {
        const resolution: ResolvedAccount =
            choiceModeOf(input) === 'auto' ? this.resolveOrThrow(statement, await this.accounts.list()) : { kind: 'create' };
        if (resolution.kind === 'create') {
            await this.consumePreview(previewId);
            return this.createTarget(input, statement);
        }
        return this.prepareExistingTarget(resolution, statement, previewId);
    }

    private resolveOrThrow(statement: ParsedStatement, accounts: readonly FinancialAccount[]): ResolvedAccount {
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
        return resolution;
    }

    private async prepareExistingTarget(
        resolution: ExistingResolution,
        statement: ParsedStatement,
        previewId: string | null
    ): Promise<Target> {
        this.assertReady(statement, resolution.account);
        await this.consumePreview(previewId);
        return { account: resolution.account, created: false, fillLast4: resolution.fillLast4 };
    }

    private async consumePreview(previewId: string | null): Promise<void> {
        if (previewId !== null) {
            await this.previews.consume(previewId);
        }
    }

    private async save(batch: Batch, target: Target, startedAt: number): Promise<ImportCommitView> {
        try {
            const view: ImportCommitView = await this.run(target.account, batch);
            await this.persistLast4(target);
            this.report(batch, view, startedAt);
            return view;
        } catch (error) {
            await this.discardNewAccount(target);
            this.logs.record('failed', { format: batch.format, durationMs: Date.now() - startedAt, sizeBytes: batch.sizeBytes });
            this.metrics.imported(batch.format, 'failed');
            throw error;
        }
    }

    private async persistLast4(target: Target): Promise<void> {
        if (target.fillLast4 !== null) {
            await this.accounts.fillNumberLast4(target.account.id, target.fillLast4);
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
        return { account, created: true, fillLast4: null };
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
            periodEnd: period.end,
            ...batch.statement.declaration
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
            similar: result.similar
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

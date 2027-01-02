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
import {
    FinancialAccount,
    FinancialAccountService,
    Last4Reservation,
    ReservedLast4
} from '../../transactions/services/financial-account.service';
import { IngestionBatch, IngestionResult, TransactionIngestionService } from '../../transactions/services/transaction-ingestion.service';
import {
    ImportChannel,
    ImportView,
    TransactionImportService,
    UndoImportResult
} from '../../transactions/services/transaction-import.service';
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
    readonly replacesImportId?: string;
    readonly format?: ImportFormat;
    readonly mapping?: CsvMapping;
}

export interface ModelCommitInput extends AccountChoice {
    readonly previewId: string;
}

interface Target {
    readonly account: FinancialAccount;
    readonly created: boolean;
    readonly reservation: Last4Reservation | null;
}

interface PreparedCommit {
    readonly batch: Batch;
    readonly target: Target;
    readonly recorded: ImportView;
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

const DEFAULT_ACCOUNT_NAME: string = 'Conta do extrato';

function isCreateChoice(input: AccountChoice): boolean {
    return input.newAccountName !== undefined || input.newAccountKind !== undefined;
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

function monthCountsOf(rows: readonly ParsedRow[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const row of rows) {
        const month: string = row.date.slice(0, 7);
        counts[month] = (counts[month] ?? 0) + 1;
    }
    return counts;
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
        const initial: ParsedFile = this.parseUpload(upload, input, null);
        this.assertReady(initial.statement, null);
        if (input.replacesImportId !== undefined) {
            return this.replace(input.replacesImportId, upload, input, channel, initial, startedAt);
        }
        const prepared: PreparedCommit = await this.accounts.withAccountLock((): Promise<PreparedCommit> =>
            this.prepareLockedUpload(upload, input, channel, initial)
        );
        return this.execute(prepared, startedAt);
    }

    public async commitPreview(input: ModelCommitInput, channel: ImportChannel): Promise<ImportCommitView> {
        const startedAt: number = Date.now();
        const open: OpenModelPreview = await this.previews.requireOpen(input.previewId);
        const batch: Batch = {
            statement: statementOfReading(open.reading),
            format: MODEL_FORMAT,
            channel,
            fileName: open.preview.fileName,
            sha256: open.preview.fileSha256,
            sizeBytes: undefined
        };
        this.assertReady(batch.statement, null);
        const prepared: PreparedCommit = await this.accounts.withAccountLock((): Promise<PreparedCommit> =>
            this.prepareLockedPreview(batch, input)
        );
        return this.execute(prepared, startedAt);
    }

    private parseUpload(upload: UploadedStatement, input: CommitInput, currency: string | null): ParsedFile {
        return this.parser.parse(upload.buffer, { format: input.format, mapping: input.mapping, currency });
    }

    private async replace(
        id: string,
        upload: UploadedStatement,
        input: CommitInput,
        channel: ImportChannel,
        initial: ParsedFile,
        startedAt: number
    ): Promise<ImportCommitView> {
        const batch: Batch = this.batchOf(initial, upload, input, channel);
        try {
            const view: ImportCommitView = await this.accounts.withAccountLock(async (): Promise<ImportCommitView> => {
                const undo: UndoImportResult = await this.imports.undoForReplacement(id, {
                    fileSha256: initial.sha256,
                    itemsFor: (account: FinancialAccount): IngestionBatch['items'] => {
                        const file: ParsedFile = this.reparseForCurrency(upload, input, initial, account);
                        return this.parser.toIncoming(file.statement.rows, account.id, account.currency);
                    }
                });
                return this.ingest(await this.prepareLockedUpload(upload, input, channel, initial), undo);
            });
            this.report(batch, view, startedAt);
            return view;
        } catch (error) {
            this.reportFailure(batch, startedAt);
            throw error;
        }
    }

    private batchOf(file: ParsedFile, upload: UploadedStatement, input: CommitInput, channel: ImportChannel): Batch {
        return {
            statement: file.statement,
            format: input.format ?? file.detectedFormat,
            channel,
            fileName: sanitizeFileName(upload.originalname),
            sha256: file.sha256,
            sizeBytes: file.sizeBytes
        };
    }

    private async prepareLockedUpload(
        upload: UploadedStatement,
        input: CommitInput,
        channel: ImportChannel,
        initial: ParsedFile
    ): Promise<PreparedCommit> {
        const target: Target = await this.resolveLockedTarget(initial.statement, input, null);
        const file: ParsedFile = this.reparseForCurrency(upload, input, initial, target.account);
        return this.recordTarget(this.batchOf(file, upload, input, channel), target);
    }

    private reparseForCurrency(upload: UploadedStatement, input: CommitInput, initial: ParsedFile, account: FinancialAccount): ParsedFile {
        if (initial.statement.currency !== null || account.currency === DEFAULT_CURRENCY) {
            return initial;
        }
        return this.parseUpload(upload, input, account.currency);
    }

    private async prepareLockedPreview(batch: Batch, input: ModelCommitInput): Promise<PreparedCommit> {
        const target: Target = await this.resolveLockedTarget(batch.statement, input, input.previewId);
        return this.recordTarget(batch, target);
    }

    private async resolveLockedTarget(statement: ParsedStatement, input: AccountChoice, previewId: string | null): Promise<Target> {
        if (input.accountId !== undefined) {
            return this.prepareExplicitTarget(input.accountId, statement, previewId);
        }
        const resolution: ResolvedAccount = isCreateChoice(input)
            ? { kind: 'create' }
            : this.resolveOrThrow(statement, await this.accounts.list());
        if (resolution.kind === 'create') {
            await this.consumePreview(previewId);
            return this.createTarget(input, statement);
        }
        return this.prepareExistingTarget(resolution, statement, previewId);
    }

    private async prepareExplicitTarget(accountId: string, statement: ParsedStatement, previewId: string | null): Promise<Target> {
        const account: FinancialAccount = await this.accounts.requireById(accountId);
        return this.prepareExistingTarget({ kind: 'existing', account, fillLast4: null }, statement, previewId);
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
        if (resolution.fillLast4 === null) {
            return { account: resolution.account, created: false, reservation: null };
        }
        const reserved: ReservedLast4 = await this.accounts.reserveNumberLast4(resolution.account.id, resolution.fillLast4);
        return { account: reserved.account, created: false, reservation: reserved.reservation };
    }

    private async consumePreview(previewId: string | null): Promise<void> {
        if (previewId !== null) {
            await this.previews.consume(previewId);
        }
    }

    private async execute(prepared: PreparedCommit, startedAt: number): Promise<ImportCommitView> {
        try {
            const view: ImportCommitView = await this.ingest(prepared, null);
            this.report(prepared.batch, view, startedAt);
            return view;
        } catch (error) {
            await this.cleanupFailure(prepared);
            this.reportFailure(prepared.batch, startedAt);
            throw error;
        }
    }

    private reportFailure(batch: Batch, startedAt: number): void {
        this.logs.record('failed', { format: batch.format, durationMs: Date.now() - startedAt, sizeBytes: batch.sizeBytes });
        this.metrics.imported(batch.format, 'failed');
    }

    private async cleanupFailure(prepared: PreparedCommit): Promise<void> {
        await this.rollback(prepared.recorded.id);
        await this.discardNewAccount(prepared.target, prepared.recorded.id);
        await this.releaseReservedLast4(prepared.target, prepared.recorded.id);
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
        return { account, created: true, reservation: null };
    }

    private async recordTarget(batch: Batch, target: Target): Promise<PreparedCommit> {
        const rows: readonly ParsedRow[] = batch.statement.rows;
        const period: PeriodBounds = periodOf(rows);
        const recorded: ImportView = await this.imports.record({
            accountId: target.account.id,
            format: batch.format,
            channel: batch.channel,
            fileName: batch.fileName,
            fileSha256: batch.sha256,
            rows: rows.length,
            periodStart: period.start,
            periodEnd: period.end,
            ...batch.statement.declaration,
            createdAccount: target.created,
            filledNumberLast4: target.reservation?.numberLast4 ?? null
        });
        return { batch, target, recorded };
    }

    private incomingOf({ target: { account }, batch, recorded }: PreparedCommit): IngestionBatch {
        return {
            accountId: account.id,
            source: sourceOf(batch.format),
            importId: recorded.id,
            channel: batch.channel,
            items: this.parser.toIncoming(batch.statement.rows, account.id, account.currency)
        };
    }

    private async ingest(prepared: PreparedCommit, replacement: UndoImportResult | null): Promise<ImportCommitView> {
        const { target, batch, recorded }: PreparedCommit = prepared;
        const rows: readonly ParsedRow[] = batch.statement.rows;
        const result: IngestionResult = await this.ingestion.ingest(this.incomingOf(prepared), replacement);
        const finished: ImportView = await this.imports.finish(recorded.id, {
            inserted: result.inserted,
            duplicates: rows.length - result.inserted - result.rejected,
            rejected: batch.statement.rejections.length + result.rejected
        });
        return {
            ...toImportSummary(finished, target.account.name),
            monthCounts: monthCountsOf(rows),
            updated: result.visibleImportUpdates,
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

    private async discardNewAccount(target: Target, failedImportId: string): Promise<void> {
        if (!target.created) {
            return;
        }
        try {
            await this.accounts.removeFileAccountIfUnused(target.account.id, failedImportId);
        } catch (error) {
            this.logs.rollbackFailed(target.account.id, error instanceof Error ? error.name : 'unknown');
        }
    }

    private async releaseReservedLast4(target: Target, failedImportId: string): Promise<void> {
        if (target.reservation === null) {
            return;
        }
        try {
            await this.accounts.releaseNumberLast4(target.account.id, target.reservation, failedImportId);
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

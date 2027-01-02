import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AppError } from '../../../shared/errors/app.error';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { readB3Report } from '../domain/b3/b3-file.reader';
import { readCryptoCsv } from '../domain/crypto/crypto-csv.reader';
import { sanitizeFileName } from '../domain/file-name';
import { InvestmentImportPreviewDomain } from '../domain/investment-import-preview.domain';
import { FileRequiredError } from '../domain/investment-import.errors';
import {
    CommitView,
    EffectLine,
    LINE_REASONS,
    LINE_STATUSES,
    LineEdit,
    OperationLineView,
    POSITION_MODES,
    PreviewView,
    UploadedReport
} from '../domain/investment-import.types';
import { B3ReportKind, ParsedInvestmentStatement } from '../domain/investment-statement.types';
import { modelFileKindOf } from '../domain/model/file-kind';
import { InvestmentImportCommitService } from './investment-import-commit.service';
import { InvestmentImportPreviewService } from './investment-import-preview.service';

export type { UploadedReport } from '../domain/investment-import.types';

export type InvestmentFileFormat = 'b3' | 'crypto_csv' | 'model' | 'unknown';

export interface InvestmentFileFacts {
    readonly name: string;
    readonly sha256: string;
    readonly format: InvestmentFileFormat;
    readonly useAccountConsent?: boolean;
    readonly b3Reports: readonly B3ReportKind[];
}

export interface InvestmentFilePosition {
    readonly ticker: string;
    readonly name: string;
    readonly quantity: string | null;
    readonly averagePrice: string | null;
}

export interface InvestmentFileReading {
    readonly previewId: string;
    readonly expiresAt: string;
    readonly source: string;
    readonly documentType: string | null;
    readonly operations: number;
    readonly assets: number;
    readonly blocked: number;
    readonly duplicates: number;
    readonly addsToPosition: number;
    readonly assumedCost: number;
    readonly positions: readonly InvestmentFilePosition[];
}

export type InvestmentFileOutcome =
    { readonly kind: 'read'; readonly reading: InvestmentFileReading } | { readonly kind: 'unreadable'; readonly reason: string };

export const MAX_REVIEW_POSITIONS: number = 50;

const UNREADABLE_CODES: ReadonlySet<string> = new Set([
    'format.not_recognized',
    'format.too_many_rows',
    'model.unreadable',
    'file.too_many_pages',
    'file.unreadable'
]);

function isUnreadable(error: unknown): error is AppError {
    return error instanceof AppError && UNREADABLE_CODES.has(error.code);
}

function countWhere(lines: readonly OperationLineView[], test: (line: OperationLineView) => boolean): number {
    return lines.filter(test).length;
}

function positionOf(line: EffectLine): InvestmentFilePosition {
    return {
        ticker: line.ticker,
        name: line.name,
        quantity: line.after?.quantity ?? null,
        averagePrice: line.after?.averagePrice ?? null
    };
}

function readingOf(view: PreviewView): InvestmentFileReading {
    const lines: OperationLineView[] = view.operations.filter((line: OperationLineView): boolean => line.status !== LINE_STATUSES.ignored);
    return {
        previewId: view.previewId,
        expiresAt: view.expiresAt,
        source: view.source,
        documentType: view.documentType,
        operations: lines.length,
        assets: view.effect.length,
        blocked: countWhere(lines, (line: OperationLineView): boolean => line.status === LINE_STATUSES.blocked),
        duplicates: countWhere(lines, (line: OperationLineView): boolean => line.status === LINE_STATUSES.duplicate),
        addsToPosition: countWhere(lines, (line: OperationLineView): boolean => line.reason === LINE_REASONS.positionModeRequired),
        assumedCost: countWhere(lines, (line: OperationLineView): boolean => line.reason === LINE_REASONS.assumedCost),
        positions: view.effect.slice(0, MAX_REVIEW_POSITIONS).map(positionOf)
    };
}

function settledEditOf(line: OperationLineView): LineEdit | null {
    if (line.status === LINE_STATUSES.blocked) {
        return { lineId: line.lineId, skip: true };
    }
    if (line.reason === LINE_REASONS.positionModeRequired) {
        return { lineId: line.lineId, positionMode: POSITION_MODES.add };
    }
    return null;
}

async function b3ReportsOf(bytes: Uint8Array): Promise<readonly B3ReportKind[] | null> {
    try {
        const statement: ParsedInvestmentStatement = await readB3Report(bytes);
        return statement.reportKinds;
    } catch (error: unknown) {
        if (error instanceof AppError && error.code === 'format.not_recognized') {
            return null;
        }
        return [];
    }
}

@Injectable()
export class InvestmentFileIntakeService {
    public constructor(
        private readonly previews: InvestmentImportPreviewService,
        private readonly commits: InvestmentImportCommitService,
        private readonly previewDomain: InvestmentImportPreviewDomain,
        private readonly consent: AiConsentService
    ) {}

    public present(upload: UploadedReport | undefined): UploadedReport {
        if (upload === undefined) {
            throw new FileRequiredError();
        }
        return upload;
    }

    public async describe(upload: UploadedReport): Promise<InvestmentFileFacts> {
        const base: Pick<InvestmentFileFacts, 'name' | 'sha256'> = {
            name: sanitizeFileName(upload.originalname),
            sha256: createHash('sha256').update(upload.buffer).digest('hex')
        };
        if (modelFileKindOf(upload.buffer) !== null) {
            return { ...base, format: 'model', b3Reports: [], useAccountConsent: (await this.consent.policy()).unified };
        }
        if (readCryptoCsv(upload.buffer) !== null) {
            return { ...base, format: 'crypto_csv', b3Reports: [] };
        }
        const reports: readonly B3ReportKind[] | null = await b3ReportsOf(upload.buffer);
        if (reports === null) {
            return { ...base, format: 'unknown', b3Reports: [] };
        }
        return { ...base, format: 'b3', b3Reports: reports };
    }

    public async read(upload: UploadedReport, modelConsent: boolean | undefined): Promise<InvestmentFileOutcome> {
        try {
            const view: PreviewView = await this.previews.preview(upload, { modelConsent });
            return { kind: 'read', reading: readingOf(view) };
        } catch (error: unknown) {
            if (isUnreadable(error)) {
                return { kind: 'unreadable', reason: error.code };
            }
            throw error;
        }
    }

    public async isOpen(previewId: string): Promise<boolean> {
        return (await this.previewDomain.findOpen(previewId)) !== null;
    }

    public async commit(previewId: string): Promise<CommitView> {
        const view: PreviewView | null = await this.previews.rebuild(previewId, { documentType: null, notes: [] });
        const edits: LineEdit[] = (view?.operations ?? []).flatMap((line: OperationLineView): LineEdit[] => {
            const edit: LineEdit | null = settledEditOf(line);
            return edit === null ? [] : [edit];
        });
        return this.commits.commit({ previewId, edits, fixedIncome: [] });
    }
}

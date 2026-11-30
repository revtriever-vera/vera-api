import { Injectable } from '@nestjs/common';
import { Page } from '../../../shared/pagination/pagination.types';
import { AppError } from '../../../shared/errors/app.error';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { FixedIncomeTitleImporterService } from '../../fixed-income/services/fixed-income-title-importer.service';
import { InvestmentImportReaderService, InvestmentImportRecord } from '../../positions/services/investment-import-reader.service';
import { PositionOperationsService } from '../../positions/services/position-operations.service';
import { ImportUndoBlockedError, UndoBlockReason } from '../domain/investment-import.errors';
import { ImportRecordView } from '../domain/investment-import.types';
import { InvestmentImportLogService } from '../services/investment-import-log.service';
import { InvestmentImportMetricsService } from '../services/investment-import-metrics.service';

const UNDO_BLOCK_REASONS: Readonly<Record<string, UndoBlockReason>> = {
    'positions.undo_blocked_by_later_import': 'later_import',
    'positions.undo_blocked_by_manual_contribution': 'manual_contribution',
    'positions.changed_since_import': 'position_changed'
};

function viewOf(record: InvestmentImportRecord, fixedIncomeTitles: number): ImportRecordView {
    return {
        id: record.id,
        source: record.source,
        fileName: record.fileName,
        status: record.status,
        operations: record.operations,
        fixedIncomeTitles,
        createdAt: record.createdAt.toISOString()
    };
}

@Injectable()
export class InvestmentImportListApplication {
    public constructor(
        private readonly records: InvestmentImportReaderService,
        private readonly positions: PositionOperationsService,
        private readonly titles: FixedIncomeTitleImporterService,
        private readonly logs: InvestmentImportLogService,
        private readonly metrics: InvestmentImportMetricsService
    ) {}

    public async list(page: number, pageSize: number): Promise<Page<ImportRecordView>> {
        const result: Page<InvestmentImportRecord> = await this.records.page(page, pageSize);
        const counts: ReadonlyMap<string, number> = await this.titles.countByImports(result.data.map((record) => record.id));
        return { data: result.data.map((record) => viewOf(record, counts.get(record.id) ?? 0)), pagination: result.pagination };
    }

    public async undo(id: string): Promise<{ undone: boolean }> {
        const startedAt: number = Date.now();
        const record: InvestmentImportRecord = await this.records.require(id);
        await this.revert(id);
        const durationMs: number = Date.now() - startedAt;
        this.logs.record('undone', { source: record.source, importId: id, durationMs });
        this.metrics.outcome(record.source, 'undone', durationMs);
        return { undone: true };
    }

    @UsingTransaction()
    private async revert(id: string): Promise<void> {
        try {
            await this.positions.undo(id);
        } catch (error) {
            throw translateUndoError(error);
        }
        await this.titles.removeByImport(id);
    }
}

function translateUndoError(error: unknown): unknown {
    if (!(error instanceof AppError)) {
        return error;
    }
    const reason: UndoBlockReason | undefined = UNDO_BLOCK_REASONS[error.code];
    return reason === undefined ? error : new ImportUndoBlockedError(reason, error);
}

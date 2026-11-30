import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { FixedIncomeTitleImporterService } from '../../fixed-income/services/fixed-income-title-importer.service';
import { InvestmentImportReaderService } from '../../positions/services/investment-import-reader.service';
import { PositionOperationsService } from '../../positions/services/position-operations.service';
import { AppError } from '../../../shared/errors/app.error';
import { InvestmentImportLogService } from '../services/investment-import-log.service';
import { InvestmentImportMetricsService } from '../services/investment-import-metrics.service';
import { InvestmentImportListApplication } from './investment-import-list.application';

function record(id: string, operations: number) {
    return { id, source: 'b3', fileName: `${id}.xlsx`, status: 'completed', operations, createdAt: new Date('2026-10-12T10:00:00Z') };
}

describe('InvestmentImportListApplication.list', () => {
    it('traz a contagem de títulos de renda fixa de cada importação', async () => {
        const pagination = { page: 1, pageSize: 20, totalRecords: 2, totalPages: 1 };
        const records = { page: vi.fn().mockResolvedValue({ data: [record('a', 0), record('b', 3)], pagination }) };
        const titles = { countByImports: vi.fn().mockResolvedValue(new Map([['a', 4]])) };
        const app = new InvestmentImportListApplication(
            records as unknown as InvestmentImportReaderService,
            {} as PositionOperationsService,
            titles as unknown as FixedIncomeTitleImporterService,
            {} as InvestmentImportLogService,
            {} as InvestmentImportMetricsService
        );

        const result = await app.list(1, 20);

        expect(titles.countByImports).toHaveBeenCalledWith(['a', 'b']);
        expect(result.data.map((r) => [r.operations, r.fixedIncomeTitles])).toEqual([
            [0, 4],
            [3, 0]
        ]);
    });
});

class PositionsError extends AppError {
    public constructor(code: string, meta: Record<string, string>) {
        super({ code, status: 409, detail: 'blocked', meta });
    }
}

function positionsError(code: string, meta: Record<string, string>): AppError {
    return new PositionsError(code, meta);
}

describe('InvestmentImportListApplication.undo', () => {
    beforeEach(() => {
        TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
    });

    function appUndoingWith(error: AppError): InvestmentImportListApplication {
        return new InvestmentImportListApplication(
            { require: vi.fn().mockResolvedValue(record('a', 1)) } as unknown as InvestmentImportReaderService,
            { undo: vi.fn().mockRejectedValue(error) } as unknown as PositionOperationsService,
            {} as FixedIncomeTitleImporterService,
            {} as InvestmentImportLogService,
            {} as InvestmentImportMetricsService
        );
    }

    it('diz que um aporte registrado depois bloqueia o desfazer', async () => {
        const app = appUndoingWith(
            positionsError('positions.undo_blocked_by_manual_contribution', { contributionImportId: 'c1', contributionDate: '2026-11-20' })
        );

        await expect(app.undo('a')).rejects.toMatchObject({
            code: 'import.undo_blocked',
            meta: { reason: 'manual_contribution', contributionImportId: 'c1', contributionDate: '2026-11-20' }
        });
    });

    it('diz que outra importação bloqueia o desfazer', async () => {
        const app = appUndoingWith(
            positionsError('positions.undo_blocked_by_later_import', { laterImportId: 'b', laterImportDate: '2026-11-21' })
        );

        await expect(app.undo('a')).rejects.toMatchObject({ code: 'import.undo_blocked', meta: { reason: 'later_import' } });
    });
});

import { describe, expect, it, vi } from 'vitest';
import { makeFinancialAccount, makeTransactionImport } from '../../../../test/support/spending-factories';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { TransactionImportUndoService } from './transaction-import-undo.service';
import { TransactionImportService } from './transaction-import.service';

interface Built {
    readonly service: TransactionImportService;
    readonly imports: Record<string, ReturnType<typeof vi.fn>>;
    readonly transactions: Record<string, ReturnType<typeof vi.fn>>;
    readonly undoService: Record<string, ReturnType<typeof vi.fn>>;
}

function build(): Built {
    const imports: Record<string, ReturnType<typeof vi.fn>> = {
        record: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1', status: 'processing' })),
        finish: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1' })),
        require: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1' })),
        page: vi.fn().mockResolvedValue({
            data: [makeTransactionImport({ id: 'i1' })],
            pagination: { page: 1, pageSize: 50, totalRecords: 1, totalPages: 1 }
        }),
        countCompleted: vi.fn().mockResolvedValue(2),
        findCompletedByHash: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1' }))
    };
    const transactions: Record<string, ReturnType<typeof vi.fn>> = {
        countUncategorizedOutgoingOfImport: vi.fn().mockResolvedValue(3)
    };
    const undoService: Record<string, ReturnType<typeof vi.fn>> = {
        undo: vi.fn().mockResolvedValue({ removed: 2, restored: 1, skipped: [] })
    };
    const service: TransactionImportService = new TransactionImportService(
        imports as unknown as TransactionImportDomain,
        { require: vi.fn().mockResolvedValue(makeFinancialAccount({ id: 'acc-1' })) } as unknown as FinancialAccountDomain,
        transactions as unknown as TransactionDomain,
        undoService as unknown as TransactionImportUndoService
    );
    return { service, imports, transactions, undoService };
}

describe('TransactionImportService', () => {
    it('registra o lote antes da ingestão e grava o resultado depois', async () => {
        const { service, imports } = build();

        const recorded = await service.record({
            accountId: 'a',
            format: 'ofx',
            channel: 'upload',
            fileName: 'x.ofx',
            fileSha256: 'a'.repeat(64),
            rows: 3
        });
        const finished = await service.finish('i1', { inserted: 2, duplicates: 1, rejected: 0 });

        expect(recorded).toMatchObject({ id: 'i1', status: 'processing' });
        expect(finished).toMatchObject({ id: 'i1', status: 'completed' });
        expect(imports['finish']).toHaveBeenCalledWith('i1', { inserted: 2, duplicates: 1, rejected: 0 });
    });

    it('delega o desfazer ao serviço próprio de reversão', async () => {
        const { service, undoService } = build();

        await expect(service.undo('i1')).resolves.toEqual({ removed: 2, restored: 1, skipped: [] });
        expect(undoService['undo']).toHaveBeenCalledWith('i1');
    });

    it('lista a página de lotes, conta concluídos e saídas sem categoria, e consulta por id ou hash', async () => {
        const { service, imports } = build();

        const page = await service.list(1);
        expect(page.data[0]).toMatchObject({ id: 'i1', fileName: 'extrato.ofx' });
        expect(page.pagination.totalRecords).toBe(1);
        await expect(service.countCompleted()).resolves.toBe(2);
        await expect(service.countUncategorizedOutgoing('i1')).resolves.toBe(3);
        await expect(service.find('i1')).resolves.toMatchObject({ id: 'i1' });
        await expect(service.findCompletedByHash('a'.repeat(64))).resolves.toMatchObject({ id: 'i1' });
        imports['findCompletedByHash']?.mockResolvedValue(null);
        await expect(service.findCompletedByHash('b'.repeat(64))).resolves.toBeNull();
        await service.list(3, 20);
        expect(imports['page']).toHaveBeenCalledWith(3, 20);
    });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTransactionImport } from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { TransactionImportService } from './transaction-import.service';
import { TransactionsChangedService } from './transactions-changed.service';

function build(status: string = 'completed'): {
    service: TransactionImportService;
    imports: Record<string, ReturnType<typeof vi.fn>>;
    transactions: Record<string, ReturnType<typeof vi.fn>>;
    notify: ReturnType<typeof vi.fn>;
} {
    const imports: Record<string, ReturnType<typeof vi.fn>> = {
        record: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1', status: 'processing' })),
        finish: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1' })),
        require: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1', status })),
        markUndone: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1', status: 'undone' })),
        page: vi.fn().mockResolvedValue({
            data: [makeTransactionImport({ id: 'i1' })],
            pagination: { page: 1, pageSize: 50, totalRecords: 1, totalPages: 1 }
        }),
        countCompleted: vi.fn().mockResolvedValue(2),
        findCompletedByHash: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1' }))
    };
    const transactions: Record<string, ReturnType<typeof vi.fn>> = {
        removeByImport: vi.fn().mockResolvedValue(5),
        releaseAbsorbedByImport: vi.fn().mockResolvedValue(2)
    };
    const notify: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const service: TransactionImportService = new TransactionImportService(
        imports as unknown as TransactionImportDomain,
        { require: vi.fn().mockResolvedValue({}) } as unknown as FinancialAccountDomain,
        transactions as unknown as TransactionDomain,
        { notify } as unknown as TransactionsChangedService
    );
    return { service, imports, transactions, notify };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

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

    it('desfazer remove as linhas, solta as absorvidas e marca o lote como undone', async () => {
        const { service, imports, transactions, notify } = build();

        const undone = await service.undo('i1');

        expect(notify).toHaveBeenCalledTimes(1);
        expect(undone).toEqual({ removed: 5 });
        expect(transactions['removeByImport']).toHaveBeenCalledWith('i1');
        expect(transactions['releaseAbsorbedByImport']).toHaveBeenCalledWith('i1');
        expect(imports['markUndone']).toHaveBeenCalledWith('i1');
    });

    it('desfazer um lote já desfeito não faz nada', async () => {
        const { service, transactions } = build('undone');

        await expect(service.undo('i1')).resolves.toEqual({ removed: 0 });
        expect(transactions['removeByImport']).not.toHaveBeenCalled();
    });

    it('lista a página de lotes e conta os concluídos', async () => {
        const { service } = build();

        const page = await service.list(1);

        expect(page.data[0]).toMatchObject({ id: 'i1', fileName: 'extrato.ofx' });
        expect(page.pagination.totalRecords).toBe(1);
        await expect(service.countCompleted()).resolves.toBe(2);
    });
    it('consulta um lote pelo id, com 404 do domínio quando não existe', async () => {
        const { service, imports } = build();

        await expect(service.find('i1')).resolves.toMatchObject({ id: 'i1' });
        expect(imports['require']).toHaveBeenCalledWith('i1');
    });

    it('acha o último lote concluído pelo hash do arquivo, ou nulo', async () => {
        const { service, imports } = build();

        await expect(service.findCompletedByHash('a'.repeat(64))).resolves.toMatchObject({ id: 'i1' });
        imports['findCompletedByHash']?.mockResolvedValue(null);
        await expect(service.findCompletedByHash('b'.repeat(64))).resolves.toBeNull();
    });

    it('lista com o tamanho de página pedido', async () => {
        const { service, imports } = build();

        await service.list(3, 20);

        expect(imports['page']).toHaveBeenCalledWith(3, 20);
    });
});

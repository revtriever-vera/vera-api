import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTransactionImport, makeTransactionSnapshot } from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { TransactionImportsRepository } from '../repositories/transaction-imports.repository';
import { TransactionImportChangeDomain } from './transaction-import-change.domain';
import { TransactionImportDomain } from './transaction-import.domain';

function build(found: unknown = makeTransactionImport({ id: 'i1' })): {
    domain: TransactionImportDomain;
    repo: Record<string, ReturnType<typeof vi.fn>>;
    changes: Record<string, ReturnType<typeof vi.fn>>;
} {
    const repo: Record<string, ReturnType<typeof vi.fn>> = {
        create: vi.fn().mockImplementation((data: object) => Promise.resolve(makeTransactionImport({ ...data }))),
        finish: vi.fn().mockResolvedValue(found),
        findById: vi.fn().mockResolvedValue(found),
        markUndone: vi.fn().mockResolvedValue(found),
        page: vi.fn().mockResolvedValue({ data: [], pagination: { page: 1, pageSize: 50, totalRecords: 0, totalPages: 0 } }),
        countCompleted: vi.fn().mockResolvedValue(3),
        findCompletedByHash: vi.fn().mockResolvedValue(found),
        findPeriodsByIds: vi.fn().mockResolvedValue(new Map([['i1', { fromDate: '2026-09-01', toDate: '2026-09-30' }]])),
        listActiveIdsByAccount: vi.fn().mockResolvedValue(['i1']),
        hasActiveByAccountExcluding: vi.fn().mockResolvedValue(false),
        findEarliestActiveExcluding: vi.fn().mockResolvedValue(found),
        findEarliestActiveAfter: vi.fn().mockResolvedValue(found),
        markCreatedAccount: vi.fn().mockResolvedValue(undefined),
        setFilledNumberLast4IfEmpty: vi.fn().mockResolvedValue(undefined),
        receiveHandedOverRows: vi.fn().mockResolvedValue(undefined),
        softDeleteSamples: vi.fn().mockResolvedValue([makeTransactionImport({ id: 's1' })]),
        softDeleteByAccounts: vi.fn().mockResolvedValue([makeTransactionImport({ id: 'i1' })])
    };
    const changes: Record<string, ReturnType<typeof vi.fn>> = {
        recordMany: vi.fn().mockResolvedValue(undefined),
        listByImport: vi.fn().mockResolvedValue([]),
        listByTransactionIds: vi.fn().mockResolvedValue([]),
        findLinksByExternalIds: vi.fn().mockResolvedValue([]),
        listPage: vi.fn().mockResolvedValue([]),
        updateBeforeState: vi.fn().mockResolvedValue(undefined),
        promoteToUpdated: vi.fn().mockResolvedValue(undefined),
        markAsIdentity: vi.fn().mockResolvedValue(undefined),
        removeByIds: vi.fn().mockResolvedValue(1),
        removeByImports: vi.fn().mockResolvedValue(1)
    };
    return {
        domain: new TransactionImportDomain(
            repo as unknown as TransactionImportsRepository,
            changes as unknown as TransactionImportChangeDomain
        ),
        repo,
        changes
    };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('TransactionImportDomain', () => {
    it('registra o lote em processamento e conclui por padrão', async () => {
        const { domain, repo } = build();

        await domain.record({
            accountId: 'a',
            format: 'csv_generic',
            channel: 'upload',
            fileName: 'x.csv',
            fileSha256: 'b'.repeat(64),
            rows: 9,
            createdAccount: true,
            filledNumberLast4: '4321'
        });
        await domain.finish('i1', { inserted: 1, duplicates: 2, rejected: 3 });
        await domain.finish('i1', { inserted: 0, duplicates: 0, rejected: 9, status: 'failed' });

        expect(repo['create']).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'processing',
                periodStart: null,
                isSample: false,
                createdAccount: true,
                filledNumberLast4: '4321'
            })
        );
        expect(repo['finish']).toHaveBeenNthCalledWith(1, 'i1', { inserted: 1, duplicates: 2, rejected: 3, status: 'completed' });
        expect(repo['finish']).toHaveBeenNthCalledWith(2, 'i1', expect.objectContaining({ status: 'failed' }));
    });

    it('require, requireOpen, finish e markUndone levantam 404 quando o lote não existe ou está inativo', async () => {
        const missing = build(null);

        await expect(missing.domain.require('x')).rejects.toMatchObject({ code: 'imports.import_not_found' });
        await expect(missing.domain.requireOpen('x')).rejects.toMatchObject({ code: 'imports.import_not_found' });
        await expect(missing.domain.finish('x', { inserted: 0, duplicates: 0, rejected: 0 })).rejects.toMatchObject({
            code: 'imports.import_not_found'
        });
        await expect(missing.domain.markUndone('x')).rejects.toMatchObject({ code: 'imports.import_not_found' });

        await expect(build(makeTransactionImport({ id: 'u1', status: 'undone' })).domain.requireOpen('u1')).rejects.toMatchObject({
            code: 'imports.import_not_found'
        });
        await expect(build(makeTransactionImport({ id: 'f1', status: 'failed' })).domain.requireOpen('f1')).rejects.toMatchObject({
            code: 'imports.import_not_found'
        });
        await expect(build(makeTransactionImport({ id: 'p1', status: 'processing' })).domain.requireOpen('p1')).resolves.toMatchObject({
            id: 'p1',
            status: 'processing'
        });
    });

    it('lê o lote, pagina, conta, delega alterações e limpa vínculos ao apagar contas ou exemplos', async () => {
        const { domain, repo, changes } = build();
        const snap = makeTransactionSnapshot();
        const now = new Date('2026-10-01T10:00:00.000Z');

        await expect(domain.require('i1')).resolves.toMatchObject({ id: 'i1' });
        await expect(domain.markUndone('i1')).resolves.toMatchObject({ id: 'i1' });
        await expect(domain.page(1, 50)).resolves.toMatchObject({ data: [] });
        await expect(domain.countCompleted()).resolves.toBe(3);
        await expect(domain.findCompletedByHash('c'.repeat(64))).resolves.toMatchObject({ id: 'i1' });
        expect(repo['findCompletedByHash']).toHaveBeenCalledWith('c'.repeat(64));
        await expect(domain.periodsByIds([])).resolves.toEqual(new Map());
        expect(repo['findPeriodsByIds']).not.toHaveBeenCalled();
        await expect(domain.periodsByIds(['i1'])).resolves.toEqual(new Map([['i1', { fromDate: '2026-09-01', toDate: '2026-09-30' }]]));
        expect(repo['findPeriodsByIds']).toHaveBeenCalledWith(['i1']);
        await expect(domain.listActiveIdsByAccount('a')).resolves.toEqual(['i1']);
        await expect(domain.hasActiveByAccountExcluding('a', ['i1'])).resolves.toBe(false);
        await expect(domain.findEarliestActiveExcluding('a', ['i1'])).resolves.toMatchObject({ id: 'i1' });
        await expect(domain.findEarliestActiveAfter('a', now, 'i1')).resolves.toMatchObject({ id: 'i1' });
        await domain.markCreatedAccount('i1');
        await domain.setFilledNumberLast4IfEmpty('i1', '4321');
        await domain.receiveHandedOverRows('i1', 2);
        await domain.removeByAccounts([]);
        await domain.removeByAccounts(['a']);
        await expect(domain.removeSamples()).resolves.toBe(1);
        await domain.recordChanges([]);
        await domain.listChangesByImport('i1');
        await domain.listChangesByTransactionIds(['t1']);
        await domain.findChangeLinksByExternalIds(['csv:1']);
        await domain.listChangesPage(0, 1000);
        await domain.updateChangeBeforeState('c1', snap, true);
        await domain.promoteChangeToUpdated('c1', snap, false);
        await domain.markChangeAsIdentity('c1');
        await domain.removeChangesByIds(['c1']);
        await domain.removeChangesByImport('i1');

        expect(repo['receiveHandedOverRows']).toHaveBeenCalledWith('i1', 2);
        expect(repo['softDeleteByAccounts']).toHaveBeenCalledTimes(1);
        expect(changes['removeByImports']).toHaveBeenCalledWith(['i1']);
        expect(changes['removeByImports']).toHaveBeenCalledWith(['s1']);
        expect(changes['recordMany']).toHaveBeenCalledWith([]);
        expect(changes['findLinksByExternalIds']).toHaveBeenCalledWith(['csv:1']);
        expect(changes['listPage']).toHaveBeenCalledWith(0, 1000);
        expect(changes['updateBeforeState']).toHaveBeenCalledWith('c1', snap, true);
        expect(changes['promoteToUpdated']).toHaveBeenCalledWith('c1', snap, false);
        expect(changes['markAsIdentity']).toHaveBeenCalledWith('c1');
    });
});

import { describe, expect, it, vi } from 'vitest';
import { makeTransactionSnapshot } from '../../../../test/support/spending-factories';
import { TransactionImportChangesRepository } from '../repositories/transaction-import-changes.repository';
import { TransactionImportChangeDomain } from './transaction-import-change.domain';
import { TransactionImportChangeRow } from './transactions.types';

function makeRow(overrides: Partial<TransactionImportChangeRow> = {}): TransactionImportChangeRow {
    return {
        id: 'chg-1',
        companyId: 'company-1',
        importId: 'imp-2',
        transactionId: 'tx-1',
        kind: 'updated',
        beforeState: { ...makeTransactionSnapshot() },
        afterState: { ...makeTransactionSnapshot({ amountMinor: -6500 }) },
        categoryUpdated: true,
        createdAt: new Date('2026-10-02T10:00:00.000Z'),
        updatedAt: new Date('2026-10-02T10:00:00.000Z'),
        deletedAt: null,
        ...overrides
    };
}

function build(): { domain: TransactionImportChangeDomain; repo: Record<string, ReturnType<typeof vi.fn>> } {
    const repo: Record<string, ReturnType<typeof vi.fn>> = {
        createManyIfAbsent: vi.fn().mockResolvedValue(undefined),
        listByImport: vi.fn().mockResolvedValue([makeRow()]),
        listByTransactionIds: vi.fn().mockResolvedValue([makeRow({ kind: 'matched' })]),
        findLinksByExternalIds: vi.fn().mockResolvedValue([makeRow({ kind: 'identity' })]),
        listPage: vi.fn().mockResolvedValue([makeRow()]),
        patch: vi.fn().mockResolvedValue(makeRow()),
        softDeleteByIds: vi.fn().mockResolvedValue(1),
        softDeleteByImports: vi.fn().mockResolvedValue(2)
    };
    return { domain: new TransactionImportChangeDomain(repo as unknown as TransactionImportChangesRepository), repo };
}

describe('TransactionImportChangeDomain', () => {
    it('serializa snapshots em blocos de 500 e ignora lista vazia', async () => {
        const { domain, repo } = build();
        const entry = {
            importId: 'imp-2',
            transactionId: 'tx-1',
            kind: 'updated' as const,
            beforeState: makeTransactionSnapshot(),
            afterState: makeTransactionSnapshot({ amountMinor: -6500 }),
            categoryUpdated: false
        };

        await domain.recordMany([]);
        expect(repo['createManyIfAbsent']).not.toHaveBeenCalled();

        await domain.recordMany(Array.from({ length: 501 }, () => entry));

        expect(repo['createManyIfAbsent']).toHaveBeenCalledTimes(2);
        const firstBatch = repo['createManyIfAbsent']?.mock.calls[0]?.[0] as { beforeState: string; afterState: string }[];
        expect(firstBatch).toHaveLength(500);
        expect(typeof firstBatch[0]?.beforeState).toBe('string');
        expect(JSON.parse(firstBatch[0]?.afterState ?? '{}')).toMatchObject({ amountMinor: -6500 });
    });

    it('lê e valida snapshots por lote e por transações, respeitando lista vazia', async () => {
        const { domain, repo } = build();

        const byImport = await domain.listByImport('imp-2');
        const empty = await domain.listByTransactionIds([]);
        const byTx = await domain.listByTransactionIds(['tx-1']);

        expect(byImport[0]).toMatchObject({ id: 'chg-1', kind: 'updated', categoryUpdated: true });
        expect(byImport[0]?.afterState.amountMinor).toBe(-6500);
        expect(empty).toEqual([]);
        expect(byTx[0]?.kind).toBe('matched');
        expect(repo['listByTransactionIds']).toHaveBeenCalledTimes(1);

        await expect(domain.findLinksByExternalIds([])).resolves.toEqual([]);
        expect(repo['findLinksByExternalIds']).not.toHaveBeenCalled();
        const links = await domain.findLinksByExternalIds(Array.from({ length: 501 }, (_, index: number) => `csv:${String(index)}`));
        expect(links).toHaveLength(2);
        expect(links[0]?.kind).toBe('identity');
        expect(repo['findLinksByExternalIds']).toHaveBeenCalledTimes(2);

        const page = await domain.listPage(0, 1000);
        expect(page[0]).toMatchObject({ id: 'chg-1', kind: 'updated' });
        expect(repo['listPage']).toHaveBeenCalledWith(0, 1000);
    });

    it('atualiza beforeState, promove matched para updated preservando afterState e remove por ids ou lotes', async () => {
        const { domain, repo } = build();
        const before = makeTransactionSnapshot({ amountMinor: -1000 });

        await domain.updateBeforeState('chg-1', before);
        await domain.updateBeforeState('chg-2', before, true);
        await domain.promoteToUpdated('chg-3', before, true);
        await domain.markAsIdentity('chg-4');
        await expect(domain.removeByIds(['chg-1'])).resolves.toBe(1);
        await expect(domain.removeByImports(['imp-2'])).resolves.toBe(2);

        expect(repo['patch']).toHaveBeenNthCalledWith(1, 'chg-1', { beforeState: JSON.stringify(before) });
        expect(repo['patch']).toHaveBeenNthCalledWith(2, 'chg-2', { beforeState: JSON.stringify(before), categoryUpdated: true });
        expect(repo['patch']).toHaveBeenNthCalledWith(3, 'chg-3', {
            kind: 'updated',
            beforeState: JSON.stringify(before),
            categoryUpdated: true
        });
        expect(repo['patch']).toHaveBeenNthCalledWith(4, 'chg-4', { kind: 'identity' });
    });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    makeCategory,
    makeFinancialAccount,
    makeTransaction,
    makeTransactionImport,
    makeTransactionImportChange,
    makeTransactionSnapshot
} from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { CategoryReaderService } from '../../spending-categories/services/category-reader.service';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { TransactionImport } from '../domain/transactions.types';
import { TransactionImportUndoService } from './transaction-import-undo.service';
import { TransactionsChangedService } from './transactions-changed.service';

interface Built {
    readonly service: TransactionImportUndoService;
    readonly imports: Record<string, ReturnType<typeof vi.fn>>;
    readonly accounts: Record<string, ReturnType<typeof vi.fn>>;
    readonly transactions: Record<string, ReturnType<typeof vi.fn>>;
    readonly categories: Record<string, ReturnType<typeof vi.fn>>;
    readonly notify: ReturnType<typeof vi.fn>;
}

function build(overrides: Partial<TransactionImport> = {}): Built {
    const current: TransactionImport = makeTransactionImport({ id: 'i1', accountId: 'acc-1', status: 'completed', ...overrides });
    const imports: Record<string, ReturnType<typeof vi.fn>> = {
        require: vi.fn().mockResolvedValue(current),
        markUndone: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1', status: 'undone' })),
        listChangesByTransactionIds: vi.fn().mockResolvedValue([]),
        listChangesByImport: vi.fn().mockResolvedValue([]),
        removeChangesByIds: vi.fn().mockResolvedValue(0),
        removeChangesByImport: vi.fn().mockResolvedValue(0),
        updateChangeBeforeState: vi.fn().mockResolvedValue(undefined),
        promoteChangeToUpdated: vi.fn().mockResolvedValue(undefined),
        findEarliestActiveExcluding: vi.fn().mockResolvedValue(null),
        findEarliestActiveAfter: vi.fn().mockResolvedValue(null),
        markCreatedAccount: vi.fn().mockResolvedValue(undefined),
        setFilledNumberLast4IfEmpty: vi.fn().mockResolvedValue(undefined)
    };
    const accounts: Record<string, ReturnType<typeof vi.fn>> = {
        lockCompany: vi.fn().mockResolvedValue(undefined),
        lockIfActive: vi.fn().mockResolvedValue(makeFinancialAccount({ id: 'acc-1', provider: null })),
        removeMany: vi.fn().mockResolvedValue([makeFinancialAccount({ id: 'acc-1' })]),
        clearNumberLast4If: vi.fn().mockResolvedValue(true)
    };
    const transactions: Record<string, ReturnType<typeof vi.fn>> = {
        listByImport: vi.fn().mockResolvedValue([makeTransaction({ id: 't1', importId: 'i1' })]),
        listByIds: vi.fn().mockResolvedValue([]),
        findByExternalIds: vi.fn().mockResolvedValue([]),
        removeByIds: vi.fn().mockImplementation((ids: string[]) => Promise.resolve(ids.length)),
        patch: vi.fn().mockResolvedValue(makeTransaction({ id: 't1' })),
        releaseAbsorbedByImport: vi.fn().mockResolvedValue(2),
        hasAnyByAccountExcludingImport: vi.fn().mockResolvedValue(false)
    };
    const categories: Record<string, ReturnType<typeof vi.fn>> = {
        listForCompany: vi.fn().mockResolvedValue([makeCategory({ id: 'cat-a' })])
    };
    const notify: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const service: TransactionImportUndoService = new TransactionImportUndoService(
        imports as unknown as TransactionImportDomain,
        accounts as unknown as FinancialAccountDomain,
        transactions as unknown as TransactionDomain,
        categories as unknown as CategoryReaderService,
        { notify } as unknown as TransactionsChangedService
    );
    return { service, imports, accounts, transactions, categories, notify };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('TransactionImportUndoService', () => {
    it('trava empresa e conta, remove linhas exclusivas, solta absorvidas e notifica após gravar', async () => {
        const { service, imports, accounts, transactions, notify } = build();

        const undone = await service.undo('i1');

        expect(undone).toEqual({ removed: 1, restored: 0, skipped: [] });
        expect(accounts['lockCompany']).toHaveBeenCalledTimes(1);
        expect(accounts['lockIfActive']).toHaveBeenCalledWith('acc-1');
        expect(transactions['removeByIds']).toHaveBeenCalledWith(['t1']);
        expect(imports['removeChangesByImport']).toHaveBeenCalledWith('i1');
        expect(transactions['releaseAbsorbedByImport']).toHaveBeenCalledWith('i1');
        expect(imports['markUndone']).toHaveBeenCalledWith('i1');
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('desfazer um lote já desfeito ou falho não faz nada e não notifica', async () => {
        const undoneCase = build({ status: 'undone' });
        await expect(undoneCase.service.undo('i1')).resolves.toEqual({ removed: 0, restored: 0, skipped: [] });
        expect(undoneCase.accounts['lockIfActive']).not.toHaveBeenCalled();
        expect(undoneCase.notify).not.toHaveBeenCalled();

        const failedCase = build({ status: 'failed' });
        await expect(failedCase.service.undo('i1')).resolves.toEqual({ removed: 0, restored: 0, skipped: [] });
        expect(failedCase.notify).not.toHaveBeenCalled();
    });

    it('restaura linha atualizada, ignora linha já removida, pula linha editada depois e notifica com zero removidas', async () => {
        const { service, imports, transactions, notify } = build();
        transactions['listByImport']?.mockResolvedValue([]);
        const chgOk = makeTransactionImportChange({
            id: 'chg-ok',
            importId: 'i1',
            transactionId: 'tx-ok',
            kind: 'updated',
            beforeState: makeTransactionSnapshot({ amountMinor: -5000, categoryId: 'cat-a', categorySource: 'dictionary' }),
            afterState: makeTransactionSnapshot({ amountMinor: -6500, categoryId: 'cat-b', categorySource: 'dictionary' }),
            categoryUpdated: true
        });
        const chgEdited = makeTransactionImportChange({
            id: 'chg-ed',
            importId: 'i1',
            transactionId: 'tx-ed',
            kind: 'updated',
            beforeState: makeTransactionSnapshot({ amountMinor: -2000 }),
            afterState: makeTransactionSnapshot({ amountMinor: -3000 })
        });
        const chgGone = makeTransactionImportChange({
            id: 'chg-gone',
            importId: 'i1',
            transactionId: 'tx-gone',
            kind: 'updated'
        });
        imports['listChangesByImport']?.mockResolvedValue([chgOk, chgEdited, chgGone]);
        imports['listChangesByTransactionIds']?.mockResolvedValue([chgOk, chgEdited, chgGone]);
        transactions['listByIds']?.mockResolvedValue([
            makeTransaction({
                id: 'tx-ok',
                source: 'ofx',
                externalId: 'ofx:1',
                amountMinor: '-6500',
                categoryId: 'cat-b',
                categorySource: 'dictionary'
            }),
            makeTransaction({ id: 'tx-ed', source: 'ofx', externalId: 'ofx:1', amountMinor: '-9999' })
        ]);

        const undone = await service.undo('i1');

        expect(undone).toEqual({ removed: 0, restored: 1, skipped: ['tx-ed'] });
        expect(transactions['patch']).toHaveBeenCalledTimes(1);
        expect(transactions['patch']).toHaveBeenCalledWith(
            'tx-ok',
            expect.objectContaining({ amountMinor: -5000, categoryId: 'cat-a', categorySource: 'dictionary' })
        );
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('em A, B, C ao desfazer B emenda o beforeState de C (ou promove matched) e marca linha em skipped', async () => {
        const { service, imports, transactions } = build({ id: 'imp-b' });
        transactions['listByImport']?.mockResolvedValue([]);
        const beforeA = makeTransactionSnapshot({ amountMinor: -1000 });
        const afterB = makeTransactionSnapshot({ amountMinor: -2000 });
        const afterC = makeTransactionSnapshot({ amountMinor: -3000 });
        const chgB1 = makeTransactionImportChange({
            id: 'b1',
            importId: 'imp-b',
            transactionId: 'tx-1',
            kind: 'updated',
            beforeState: beforeA,
            afterState: afterB,
            categoryUpdated: true
        });
        const chgC1 = makeTransactionImportChange({
            id: 'c1',
            importId: 'imp-c',
            transactionId: 'tx-1',
            kind: 'updated',
            beforeState: afterB,
            afterState: afterC,
            categoryUpdated: false
        });
        const chgB2 = makeTransactionImportChange({
            id: 'b2',
            importId: 'imp-b',
            transactionId: 'tx-2',
            kind: 'updated',
            beforeState: beforeA,
            afterState: afterB,
            categoryUpdated: false
        });
        const chgC2 = makeTransactionImportChange({
            id: 'c2',
            importId: 'imp-c',
            transactionId: 'tx-2',
            kind: 'matched',
            beforeState: afterB,
            afterState: afterB,
            categoryUpdated: false
        });
        imports['listChangesByImport']?.mockResolvedValue([chgB1, chgB2]);
        imports['listChangesByTransactionIds']?.mockResolvedValue([chgB1, chgC1, chgB2, chgC2]);
        transactions['listByIds']?.mockResolvedValue([
            makeTransaction({ id: 'tx-1', amountMinor: '-3000' }),
            makeTransaction({ id: 'tx-2', amountMinor: '-2000' })
        ]);

        const undone = await service.undo('imp-b');

        expect(undone).toEqual({ removed: 0, restored: 0, skipped: ['tx-1', 'tx-2'] });
        expect(imports['updateChangeBeforeState']).toHaveBeenCalledWith('c1', beforeA, true);
        expect(imports['promoteChangeToUpdated']).toHaveBeenCalledWith('c2', beforeA, afterB, false);
        expect(transactions['patch']).not.toHaveBeenCalled();
    });

    it('em A, B ao desfazer A transfere a posse para B e aplica os dados de B quando casado entre arquivos', async () => {
        const { service, imports, transactions } = build({ id: 'imp-a' });
        const rowA = makeTransaction({
            id: 'tx-1',
            importId: 'imp-a',
            source: 'ofx',
            externalId: 'ofx:1',
            date: new Date(2026, 8, 9),
            amountMinor: '-3250',
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP'
        });
        const beforeSnap = makeTransactionSnapshot({
            source: 'ofx',
            externalId: 'ofx:1',
            date: '2026-09-09',
            amountMinor: -3250,
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP'
        });
        const csvSnap = makeTransactionSnapshot({
            source: 'csv',
            externalId: 'csv:h1',
            date: '2026-09-10',
            amountMinor: -3250,
            description: 'Uber',
            normalizedDescription: 'UBER'
        });
        const followerB = makeTransactionImportChange({
            id: 'chg-b',
            importId: 'imp-b',
            transactionId: 'tx-1',
            kind: 'matched',
            beforeState: beforeSnap,
            afterState: csvSnap
        });
        const followerC = makeTransactionImportChange({
            id: 'chg-c',
            importId: 'imp-c',
            transactionId: 'tx-1',
            kind: 'matched',
            beforeState: beforeSnap,
            afterState: makeTransactionSnapshot({ source: 'model', externalId: 'csv:h2', description: 'UBER' })
        });
        transactions['listByImport']?.mockResolvedValue([rowA]);
        imports['listChangesByTransactionIds']?.mockResolvedValue([followerB, followerC]);

        const undone = await service.undo('imp-a');

        expect(undone).toEqual({ removed: 0, restored: 1, skipped: [] });
        expect(transactions['removeByIds']).toHaveBeenCalledWith([]);
        expect(transactions['patch']).toHaveBeenCalledWith(
            'tx-1',
            expect.objectContaining({ importId: 'imp-b', source: 'csv', externalId: 'csv:h1', description: 'Uber' })
        );
        expect(imports['removeChangesByIds']).toHaveBeenCalledWith(['chg-b']);
        expect(imports['updateChangeBeforeState']).toHaveBeenCalledWith('chg-c', csvSnap);
    });

    it('limpa conta criada ou final preenchido quando o lote não tem sucessor, e transfere quando há outro lote ativo', async () => {
        const cleanNew = build({ createdAccount: true });
        await cleanNew.service.undo('i1');
        expect(cleanNew.accounts['removeMany']).toHaveBeenCalledWith(['acc-1']);

        const sharedNew = build({ createdAccount: true });
        sharedNew.imports['findEarliestActiveExcluding']?.mockResolvedValue(makeTransactionImport({ id: 'i2' }));
        await sharedNew.service.undo('i1');
        expect(sharedNew.imports['markCreatedAccount']).toHaveBeenCalledWith('i2');
        expect(sharedNew.accounts['removeMany']).not.toHaveBeenCalled();

        const cleanLast4 = build({ filledNumberLast4: '4321' });
        await cleanLast4.service.undo('i1');
        expect(cleanLast4.accounts['clearNumberLast4If']).toHaveBeenCalledWith('acc-1', '4321');

        const sharedLast4 = build({ filledNumberLast4: '4321' });
        sharedLast4.imports['findEarliestActiveAfter']?.mockResolvedValue(makeTransactionImport({ id: 'i3' }));
        await sharedLast4.service.undo('i1');
        expect(sharedLast4.imports['setFilledNumberLast4IfEmpty']).toHaveBeenCalledWith('i3', '4321');
        expect(sharedLast4.accounts['clearNumberLast4If']).not.toHaveBeenCalled();
    });
});

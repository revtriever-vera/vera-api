import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    makeCategory,
    makeFinancialAccount,
    makeRule,
    makeTransaction,
    makeTransactionImport,
    makeTransactionImportChange,
    makeTransactionSnapshot
} from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { CategoryReaderService } from '../../spending-categories/services/category-reader.service';
import { CategoryRuleService } from '../../spending-categories/services/category-rule.service';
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
    readonly rules: Record<string, ReturnType<typeof vi.fn>>;
    readonly notify: ReturnType<typeof vi.fn>;
}

function build(overrides: Partial<TransactionImport> = {}): Built {
    const current: TransactionImport = makeTransactionImport({ id: 'i1', accountId: 'acc-1', status: 'completed', ...overrides });
    const imports: Record<string, ReturnType<typeof vi.fn>> = {
        require: vi.fn().mockResolvedValue(current),
        markUndone: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'i1', status: 'undone' })),
        listChangesByTransactionIds: vi.fn().mockResolvedValue([]),
        listChangesByImport: vi.fn().mockResolvedValue([]),
        recordChanges: vi.fn().mockResolvedValue(undefined),
        removeChangesByIds: vi.fn().mockResolvedValue(0),
        removeChangesByImport: vi.fn().mockResolvedValue(0),
        updateChangeBeforeState: vi.fn().mockResolvedValue(undefined),
        promoteChangeToUpdated: vi.fn().mockResolvedValue(undefined),
        markChangeAsIdentity: vi.fn().mockResolvedValue(undefined),
        receiveHandedOverRows: vi.fn().mockResolvedValue(undefined),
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
        lockByImport: vi.fn().mockResolvedValue([makeTransaction({ id: 't1', importId: 'i1' })]),
        lockByIds: vi.fn().mockResolvedValue([]),
        findByExternalIds: vi.fn().mockResolvedValue([]),
        removeByIds: vi.fn().mockImplementation((ids: string[]) => Promise.resolve(ids.length)),
        reassignImport: vi.fn().mockImplementation((ids: string[]) => Promise.resolve(ids.length)),
        patch: vi.fn().mockResolvedValue(makeTransaction({ id: 't1' })),
        releaseAbsorbedByImport: vi.fn().mockResolvedValue(2),
        hasAnyByAccountExcludingImport: vi.fn().mockResolvedValue(false)
    };
    const categories: Record<string, ReturnType<typeof vi.fn>> = {
        listForCompany: vi.fn().mockResolvedValue([makeCategory({ id: 'cat-a' })])
    };
    const rules: Record<string, ReturnType<typeof vi.fn>> = {
        listForCompany: vi.fn().mockResolvedValue([makeRule({ id: 'rule-1', categoryId: 'cat-a' })])
    };
    const notify: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const service: TransactionImportUndoService = new TransactionImportUndoService(
        imports as unknown as TransactionImportDomain,
        accounts as unknown as FinancialAccountDomain,
        transactions as unknown as TransactionDomain,
        categories as unknown as CategoryReaderService,
        rules as unknown as CategoryRuleService,
        { notify } as unknown as TransactionsChangedService
    );
    return { service, imports, accounts, transactions, categories, rules, notify };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('TransactionImportUndoService', () => {
    const replacement = {
        fileSha256: 'a'.repeat(64),
        itemsFor: () => [{ externalId: 'ofx:1', date: '2026-09-10', amountMinor: -5000, currency: 'BRL', description: 'COMPRA' }]
    };
    const original = { rows: 1, inserted: 1, duplicates: 0 };
    const conflict = { code: 'imports.replace_conflict', status: 409 };

    it.each([{ status: 'processing' }, { status: 'failed' }, { status: 'undone' }, { inserted: 0 }, { fileSha256: 'b'.repeat(64) }])(
        'impede substituir lote incompatível %o antes de remover qualquer linha',
        async (patch) => {
            const { service, imports, transactions } = build({ ...original, ...patch });
            await expect(service.undoForReplacement('i1', replacement)).rejects.toMatchObject(conflict);
            expect(transactions['removeByIds']).not.toHaveBeenCalled();
            expect(imports['markUndone']).not.toHaveBeenCalled();
        }
    );

    it.each([{ categorySource: 'user' }, { amountMinor: '-6000' }, { description: 'EDITADA' }, { date: new Date(2026, 8, 11) }])(
        'impede a troca se o lançamento mudou %o',
        async (patch) => {
            const { service, transactions } = build(original);
            transactions['lockByImport']?.mockResolvedValue([makeTransaction({ externalId: 'ofx:1', ...patch })]);
            await expect(service.undoForReplacement('i1', replacement)).rejects.toMatchObject(conflict);
            expect(transactions['removeByIds']).not.toHaveBeenCalled();
        }
    );

    it('exige a remoção efetiva de todas as linhas na troca', async () => {
        const { service, transactions, imports, notify } = build(original);
        transactions['lockByImport']?.mockResolvedValue([makeTransaction({ externalId: 'ofx:1' })]);
        transactions['removeByIds']?.mockResolvedValue(0);
        await expect(service.undoForReplacement('i1', replacement)).rejects.toMatchObject(conflict);
        expect(imports['markUndone']).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    });

    it('trava empresa, conta e lançamentos, remove linhas exclusivas, solta absorvidas e notifica após gravar', async () => {
        const { service, imports, accounts, transactions, notify } = build();

        const undone = await service.undo('i1');

        expect(undone).toEqual({ removed: 1, restored: 0, skipped: [] });
        expect(accounts['lockCompany']).toHaveBeenCalledTimes(1);
        expect(accounts['lockIfActive']).toHaveBeenCalledWith('acc-1');
        expect(transactions['lockByImport']).toHaveBeenCalledWith('i1');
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

    it('trava ao ler, restaura linha atualizada, zera categoria cuja regra foi apagada, ignora removida e pula editada', async () => {
        const { service, imports, transactions, rules, notify } = build();
        transactions['lockByImport']?.mockResolvedValue([]);
        rules['listForCompany']?.mockResolvedValue([]);
        const chgOk = makeTransactionImportChange({
            id: 'chg-ok',
            importId: 'i1',
            transactionId: 'tx-ok',
            kind: 'updated',
            beforeState: makeTransactionSnapshot({ amountMinor: -5000, categoryId: 'cat-a', categorySource: 'rule', ruleId: 'rule-gone' }),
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
        transactions['lockByIds']?.mockResolvedValue([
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
        expect(transactions['lockByIds']).toHaveBeenCalledWith(['tx-ok', 'tx-ed', 'tx-gone']);
        expect(rules['listForCompany']).toHaveBeenCalledTimes(1);
        expect(transactions['patch']).toHaveBeenCalledTimes(1);
        expect(transactions['patch']).toHaveBeenCalledWith(
            'tx-ok',
            expect.objectContaining({ amountMinor: -5000, categoryId: null, categorySource: 'none', ruleId: null })
        );
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('em A, B, C emenda C só quando o antes de C bate com o depois de B, e promove matched preservando afterState de C', async () => {
        const { service, imports, transactions } = build({ id: 'imp-b' });
        transactions['lockByImport']?.mockResolvedValue([]);
        const beforeA = makeTransactionSnapshot({ amountMinor: -1000, externalId: 'ofx:F1', description: 'UBER *TRIP' });
        const afterB = makeTransactionSnapshot({ amountMinor: -2000, externalId: 'ofx:F1', description: 'UBER *TRIP B' });
        const afterC = makeTransactionSnapshot({ amountMinor: -3000, externalId: 'ofx:F1', description: 'UBER *TRIP C' });
        const manual99 = makeTransactionSnapshot({ amountMinor: -9900, externalId: 'ofx:F1', description: 'UBER *TRIP B' });
        const csvC = makeTransactionSnapshot({
            source: 'csv',
            externalId: 'csv:nubank:X',
            date: '2026-09-11',
            amountMinor: -2000,
            description: 'Uber',
            normalizedDescription: 'UBER'
        });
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
            afterState: csvC,
            categoryUpdated: false
        });
        const chgB3 = makeTransactionImportChange({
            id: 'b3',
            importId: 'imp-b',
            transactionId: 'tx-3',
            kind: 'updated',
            beforeState: beforeA,
            afterState: afterB,
            categoryUpdated: false
        });
        const chgC3 = makeTransactionImportChange({
            id: 'c3',
            importId: 'imp-c',
            transactionId: 'tx-3',
            kind: 'updated',
            beforeState: manual99,
            afterState: afterC,
            categoryUpdated: false
        });
        imports['listChangesByImport']?.mockResolvedValue([chgB1, chgB2, chgB3]);
        imports['listChangesByTransactionIds']?.mockResolvedValue([chgB1, chgC1, chgB2, chgC2, chgB3, chgC3]);
        transactions['lockByIds']?.mockResolvedValue([
            makeTransaction({ id: 'tx-1', amountMinor: '-3000', description: 'UBER *TRIP C' }),
            makeTransaction({
                id: 'tx-2',
                importId: 'imp-a',
                source: 'ofx',
                externalId: 'ofx:F1',
                amountMinor: '-2000',
                description: 'UBER *TRIP B'
            }),
            makeTransaction({ id: 'tx-3', amountMinor: '-3000', description: 'UBER *TRIP C' })
        ]);

        const undone = await service.undo('imp-b');

        expect(undone).toEqual({ removed: 0, restored: 1, skipped: ['tx-1', 'tx-3'] });
        expect(imports['updateChangeBeforeState']).toHaveBeenCalledTimes(1);
        expect(imports['updateChangeBeforeState']).toHaveBeenCalledWith('c1', beforeA, true);
        expect(imports['promoteChangeToUpdated']).toHaveBeenCalledWith('c2', beforeA, false);
        expect(imports['recordChanges']).toHaveBeenCalledWith([
            {
                importId: 'imp-a',
                transactionId: 'tx-2',
                kind: 'identity',
                beforeState: beforeA,
                afterState: beforeA,
                categoryUpdated: false
            }
        ]);
        expect(transactions['patch']).toHaveBeenCalledTimes(1);
        expect(transactions['patch']).toHaveBeenCalledWith(
            'tx-2',
            expect.objectContaining({ source: 'csv', externalId: 'csv:nubank:X', date: '2026-09-11', description: 'Uber' })
        );
    });

    it('entrega em lote os repetidos sem mudar conteúdo e atualiza a contagem do extrato receptor', async () => {
        const { service, imports, transactions } = build({ id: 'imp-a' });
        const snap1 = makeTransactionSnapshot({ externalId: 'ofx:1' });
        const snap2 = makeTransactionSnapshot({ externalId: 'ofx:2', amountMinor: -6500 });
        const rows = [
            makeTransaction({ id: 'tx-1', importId: 'imp-a', source: 'ofx', externalId: 'ofx:1' }),
            makeTransaction({ id: 'tx-2', importId: 'imp-a', source: 'ofx', externalId: 'ofx:2' })
        ];
        const c1 = makeTransactionImportChange({
            id: 'chg-1',
            importId: 'imp-b',
            transactionId: 'tx-1',
            kind: 'matched',
            beforeState: snap1,
            afterState: snap1
        });
        const c2 = makeTransactionImportChange({
            id: 'chg-2',
            importId: 'imp-b',
            transactionId: 'tx-2',
            kind: 'updated',
            afterState: snap2
        });
        transactions['lockByImport']?.mockResolvedValue(rows);
        imports['listChangesByTransactionIds']?.mockResolvedValue([c1, c2]);

        const undone = await service.undo('imp-a');

        expect(undone).toEqual({ removed: 0, restored: 0, skipped: [] });
        expect(transactions['reassignImport']).toHaveBeenCalledWith(['tx-1', 'tx-2'], 'imp-b');
        expect(transactions['patch']).not.toHaveBeenCalled();
        expect(imports['removeChangesByIds']).toHaveBeenCalledWith(['chg-1', 'chg-2']);
        expect(imports['receiveHandedOverRows']).toHaveBeenCalledWith('imp-b', 2);
    });

    it('preserva o vínculo como identity quando a entrega não pode trocar o externalId da linha', async () => {
        const { service, imports, transactions } = build({ id: 'imp-a' });
        const rowA = makeTransaction({ id: 'tx-1', importId: 'imp-a', source: 'ofx', externalId: 'ofx:1', amountMinor: '-9999' });
        const followerB = makeTransactionImportChange({
            id: 'chg-b',
            importId: 'imp-b',
            transactionId: 'tx-1',
            kind: 'matched',
            beforeState: makeTransactionSnapshot({ source: 'ofx', externalId: 'ofx:1', amountMinor: -5000 }),
            afterState: makeTransactionSnapshot({ source: 'csv', externalId: 'csv:h1', amountMinor: -5000 })
        });
        transactions['lockByImport']?.mockResolvedValue([rowA]);
        imports['listChangesByTransactionIds']?.mockResolvedValue([followerB]);

        const undone = await service.undo('imp-a');

        expect(undone).toEqual({ removed: 0, restored: 0, skipped: ['tx-1'] });
        expect(imports['markChangeAsIdentity']).toHaveBeenCalledWith('chg-b');
        expect(imports['removeChangesByIds']).toHaveBeenCalledWith([]);
        expect(imports['receiveHandedOverRows']).toHaveBeenCalledWith('imp-b', 1);
    });

    it('em A, B ao desfazer A transfere a posse para B, aplica os dados de B e atualiza a contagem de B', async () => {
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
        transactions['lockByImport']?.mockResolvedValue([rowA]);
        imports['listChangesByTransactionIds']?.mockResolvedValue([followerB, followerC]);

        const undone = await service.undo('imp-a');

        expect(undone).toEqual({ removed: 0, restored: 1, skipped: [] });
        expect(transactions['removeByIds']).toHaveBeenCalledWith([]);
        expect(transactions['patch']).toHaveBeenCalledWith(
            'tx-1',
            expect.objectContaining({ importId: 'imp-b', source: 'csv', externalId: 'csv:h1', description: 'Uber' })
        );
        expect(imports['removeChangesByIds']).toHaveBeenCalledWith(['chg-b']);
        expect(imports['receiveHandedOverRows']).toHaveBeenCalledWith('imp-b', 1);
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

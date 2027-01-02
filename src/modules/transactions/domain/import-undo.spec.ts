import { describe, expect, it } from 'vitest';
import { makeTransaction, makeTransactionImportChange, makeTransactionSnapshot } from '../../../../test/support/spending-factories';
import {
    categoryMatches,
    collectHandoverExternalIds,
    collectRestoreExternalIds,
    contentMatches,
    externalIdOwnerMap,
    followersToRepoint,
    groupChangesByTransaction,
    isExternalIdTaken,
    isInactiveImport,
    matchedSnapshotOf,
    nextChangeMapOf,
    planHandover,
    planRestore,
    snapshotOfRow,
    snapshotsEqual,
    splitOwnedRows,
    updateTakenOwners,
    updatedSnapshotOf
} from './import-undo';
import { PreparedTransaction, Transaction } from './transactions.types';

function prepared(overrides: Partial<PreparedTransaction> = {}): PreparedTransaction {
    return {
        externalId: 'ofx:1',
        date: '2026-09-12',
        amountMinor: -6500,
        description: 'COMPRA CORRIGIDA',
        normalizedDescription: 'COMPRA CORRIGIDA',
        counterpartyName: 'Loja',
        counterpartyKey: 'k'.repeat(64),
        providerCategoryId: '100',
        installmentNumber: 1,
        installmentTotal: 3,
        chosenCategoryId: null,
        ...overrides
    };
}

describe('import-undo snapshots', () => {
    it('captura snapshot da linha, da atualização com ou sem recategorização e do vínculo casado', () => {
        const row: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:1',
            date: new Date(2026, 8, 10),
            amountMinor: '-5000',
            description: 'COMPRA A',
            normalizedDescription: 'COMPRA A',
            categoryId: 'cat-a',
            categorySource: 'dictionary',
            ruleId: null
        });

        const base = snapshotOfRow(row);
        const keptCategory = updatedSnapshotOf(row, prepared(), undefined);
        const recategorized = updatedSnapshotOf(row, prepared(), { categoryId: 'cat-b', source: 'rule', ruleId: 'rule-1' });
        const matched = matchedSnapshotOf('csv', prepared({ externalId: 'csv:h1' }), row);

        expect(base).toMatchObject({
            source: 'ofx',
            externalId: 'ofx:1',
            date: '2026-09-10',
            amountMinor: -5000,
            categoryId: 'cat-a',
            categorySource: 'dictionary'
        });
        expect(keptCategory).toMatchObject({
            source: 'ofx',
            externalId: 'ofx:1',
            amountMinor: -6500,
            categoryId: 'cat-a',
            categorySource: 'dictionary'
        });
        expect(recategorized).toMatchObject({ categoryId: 'cat-b', categorySource: 'rule', ruleId: 'rule-1' });
        expect(matched).toMatchObject({ source: 'csv', externalId: 'csv:h1', categoryId: 'cat-a', categorySource: 'dictionary' });
        expect(contentMatches(row, base)).toBe(true);
        expect(categoryMatches(row, base)).toBe(true);
        expect(snapshotsEqual(base, base)).toBe(true);
        expect(snapshotsEqual(base, keptCategory)).toBe(false);
    });
});

describe('planRestore', () => {
    it('restaura o conteúdo e a categoria automática quando nada mudou depois do lote', () => {
        const before = makeTransactionSnapshot({
            amountMinor: -5000,
            description: 'COMPRA A',
            normalizedDescription: 'COMPRA A',
            categoryId: 'cat-a',
            categorySource: 'dictionary',
            ruleId: null
        });
        const after = makeTransactionSnapshot({
            amountMinor: -6500,
            description: 'NETFLIX.COM',
            normalizedDescription: 'NETFLIX COM',
            categoryId: 'cat-b',
            categorySource: 'dictionary',
            ruleId: null
        });
        const row: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:1',
            date: new Date(2026, 8, 10),
            amountMinor: '-6500',
            description: 'NETFLIX.COM',
            normalizedDescription: 'NETFLIX COM',
            categoryId: 'cat-b',
            categorySource: 'dictionary',
            ruleId: null
        });
        const change = makeTransactionImportChange({ beforeState: before, afterState: after, categoryUpdated: true });

        const plan = planRestore(row, change, new Set(['cat-a', 'cat-b']), false);

        expect(plan).toEqual({
            kind: 'restore',
            patch: expect.objectContaining({
                amountMinor: -5000,
                description: 'COMPRA A',
                normalizedDescription: 'COMPRA A',
                categoryId: 'cat-a',
                categorySource: 'dictionary',
                ruleId: null
            })
        });
    });

    it('zera a categoria automática se a categoria anterior deixou de existir', () => {
        const before = makeTransactionSnapshot({ categoryId: 'cat-gone', categorySource: 'dictionary' });
        const after = makeTransactionSnapshot({ amountMinor: -6500, categoryId: 'cat-b', categorySource: 'dictionary' });
        const row: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:1',
            amountMinor: '-6500',
            categoryId: 'cat-b',
            categorySource: 'dictionary'
        });
        const change = makeTransactionImportChange({ beforeState: before, afterState: after, categoryUpdated: true });

        const plan = planRestore(row, change, new Set(['cat-b']), false);

        expect(plan).toEqual({
            kind: 'restore',
            patch: expect.objectContaining({ amountMinor: -5000, categoryId: null, categorySource: 'none', ruleId: null })
        });
    });

    it('preserva a categoria corrigida pelo usuário enquanto restaura o valor anterior', () => {
        const before = makeTransactionSnapshot({ amountMinor: -5000, categoryId: 'cat-a', categorySource: 'dictionary' });
        const after = makeTransactionSnapshot({ amountMinor: -6500, categoryId: 'cat-b', categorySource: 'dictionary' });
        const row: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:1',
            amountMinor: '-6500',
            categoryId: 'cat-user',
            categorySource: 'user',
            ruleId: null
        });
        const change = makeTransactionImportChange({ beforeState: before, afterState: after, categoryUpdated: true });

        const plan = planRestore(row, change, new Set(['cat-a', 'cat-b', 'cat-user']), false);

        expect(plan.kind).toBe('restore');
        if (plan.kind === 'restore') {
            expect(plan.patch).toMatchObject({ amountMinor: -5000 });
            expect(plan.patch).not.toHaveProperty('categoryId');
            expect(plan.patch).not.toHaveProperty('categorySource');
        }
    });

    it('pula a linha quando o conteúdo foi alterado depois do lote', () => {
        const before = makeTransactionSnapshot({ amountMinor: -5000 });
        const after = makeTransactionSnapshot({ amountMinor: -6500 });
        const row: Transaction = makeTransaction({ source: 'ofx', externalId: 'ofx:1', amountMinor: '-9999' });
        const change = makeTransactionImportChange({ beforeState: before, afterState: after });

        expect(planRestore(row, change, new Set(), false)).toEqual({ kind: 'skip' });
    });

    it('devolve noop quando a linha já está igual ao estado anterior', () => {
        const same = makeTransactionSnapshot({ amountMinor: -5000 });
        const row: Transaction = makeTransaction({ source: 'ofx', externalId: 'ofx:1', amountMinor: '-5000' });
        const change = makeTransactionImportChange({ beforeState: same, afterState: same, categoryUpdated: false });

        expect(planRestore(row, change, new Set(), false)).toEqual({ kind: 'noop' });
    });

    it('não troca externalId na restauração quando outro lançamento ativo já usa o identificador', () => {
        const before = makeTransactionSnapshot({ source: 'csv', externalId: 'csv:old', amountMinor: -5000 });
        const after = makeTransactionSnapshot({ source: 'ofx', externalId: 'ofx:1', amountMinor: -6500 });
        const row: Transaction = makeTransaction({ source: 'ofx', externalId: 'ofx:1', amountMinor: '-6500' });
        const change = makeTransactionImportChange({ beforeState: before, afterState: after });

        const free = planRestore(row, change, new Set(), false);
        const taken = planRestore(row, change, new Set(), true);

        expect(free).toEqual({ kind: 'restore', patch: expect.objectContaining({ source: 'csv', externalId: 'csv:old' }) });
        expect(taken.kind).toBe('restore');
        if (taken.kind === 'restore') {
            expect(taken.patch).toMatchObject({ source: 'csv', amountMinor: -5000 });
            expect(taken.patch).not.toHaveProperty('externalId');
        }
    });
});

describe('planHandover', () => {
    it('só transfere importId quando o próximo lote já atualizou a linha ou há atualização posterior', () => {
        const row: Transaction = makeTransaction({ source: 'ofx', externalId: 'ofx:1', amountMinor: '-6500' });
        const updated = makeTransactionImportChange({ importId: 'imp-b', kind: 'updated' });
        const matched = makeTransactionImportChange({
            importId: 'imp-b',
            kind: 'matched',
            beforeState: makeTransactionSnapshot({ description: 'UBER *TRIP' }),
            afterState: makeTransactionSnapshot({ source: 'csv', externalId: 'csv:1', description: 'Uber' })
        });

        expect(planHandover(row, updated, false, false)).toEqual({ patch: { importId: 'imp-b' }, changedContent: false, skipped: false });
        expect(planHandover(row, matched, true, false)).toEqual({ patch: { importId: 'imp-b' }, changedContent: false, skipped: false });
    });

    it('em reenvio idêntico transfere apenas o importId sem marcar mudança de conteúdo', () => {
        const snap = makeTransactionSnapshot({ description: 'UBER *TRIP', normalizedDescription: 'UBER TRIP' });
        const row: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:1',
            description: 'UBER *TRIP',
            normalizedDescription: 'UBER TRIP'
        });
        const matched = makeTransactionImportChange({ importId: 'imp-b', kind: 'matched', beforeState: snap, afterState: snap });

        expect(planHandover(row, matched, false, false)).toEqual({ patch: { importId: 'imp-b' }, changedContent: false, skipped: false });
    });

    it('em vínculo entre arquivos aplica os dados de B mantendo a categoria e protege edição manual', () => {
        const before = makeTransactionSnapshot({
            source: 'ofx',
            externalId: 'ofx:1',
            date: '2026-09-09',
            amountMinor: -3250,
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP'
        });
        const after = makeTransactionSnapshot({
            source: 'csv',
            externalId: 'csv:h1',
            date: '2026-09-10',
            amountMinor: -3250,
            description: 'Uber',
            normalizedDescription: 'UBER'
        });
        const change = makeTransactionImportChange({ importId: 'imp-b', kind: 'matched', beforeState: before, afterState: after });
        const unchangedRow: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:1',
            date: new Date(2026, 8, 9),
            amountMinor: '-3250',
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP',
            categoryId: 'cat-user',
            categorySource: 'user'
        });
        const editedRow: Transaction = makeTransaction({ ...unchangedRow, amountMinor: '-4000' });

        const handed = planHandover(unchangedRow, change, false, false);
        expect(handed).toEqual({
            patch: expect.objectContaining({
                importId: 'imp-b',
                source: 'csv',
                externalId: 'csv:h1',
                date: '2026-09-10',
                description: 'Uber',
                normalizedDescription: 'UBER'
            }),
            changedContent: true,
            skipped: false
        });
        expect(handed.patch).not.toHaveProperty('categoryId');
        expect(planHandover(editedRow, change, false, false)).toEqual({
            patch: { importId: 'imp-b' },
            changedContent: false,
            skipped: true
        });
    });
});

describe('import-undo auxiliares de cadeia', () => {
    it('classifica lotes inativos, agrupa e separa linhas próprias entre remoção e transferência', () => {
        expect(isInactiveImport('undone')).toBe(true);
        expect(isInactiveImport('failed')).toBe(true);
        expect(isInactiveImport('processing')).toBe(false);
        expect(isInactiveImport('completed')).toBe(false);

        const r1 = makeTransaction({ id: 't1', externalId: 'ofx:1' });
        const r2 = makeTransaction({ id: 't2', externalId: 'ofx:2' });
        const cOwn = makeTransactionImportChange({ id: 'c0', importId: 'imp-a', transactionId: 't1' });
        const cB = makeTransactionImportChange({
            id: 'c1',
            importId: 'imp-b',
            transactionId: 't2',
            kind: 'matched',
            afterState: makeTransactionSnapshot({ externalId: 'csv:2' })
        });
        const cC = makeTransactionImportChange({ id: 'c2', importId: 'imp-c', transactionId: 't2', kind: 'updated' });
        const cD = makeTransactionImportChange({ id: 'c3', importId: 'imp-d', transactionId: 't2', kind: 'updated' });

        const grouped = groupChangesByTransaction([cOwn, cB, cC, cD], 'imp-a');
        const split = splitOwnedRows([r1, r2], grouped);

        expect(split.toDeleteIds).toEqual(['t1']);
        expect(split.toHandOver).toEqual([{ row: r2, nextOwner: cB, later: [cC, cD] }]);
        expect(followersToRepoint([cB, cC, cD]).map((entry) => entry.id)).toEqual(['c1', 'c2']);
        expect(nextChangeMapOf(grouped).get('c1')?.id).toBe('c2');
        expect(nextChangeMapOf(grouped).get('c3')).toBeUndefined();
        expect(collectHandoverExternalIds(split.toHandOver)).toEqual(['csv:2']);
        expect(
            collectRestoreExternalIds([
                makeTransactionImportChange({
                    beforeState: makeTransactionSnapshot({ externalId: 'csv:old' }),
                    afterState: makeTransactionSnapshot({ externalId: 'ofx:new' })
                })
            ])
        ).toEqual(['csv:old']);

        const owners = externalIdOwnerMap([r1, r2]);
        expect(isExternalIdTaken(owners, 'ofx:2', 't1')).toBe(true);
        expect(isExternalIdTaken(owners, 'ofx:1', 't1')).toBe(false);
        updateTakenOwners(owners, r1, { externalId: 'csv:1' });
        expect(owners.get('ofx:1')).toBeUndefined();
        expect(owners.get('csv:1')).toBe('t1');
    });
});

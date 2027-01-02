import { describe, expect, it } from 'vitest';
import { makeTransaction, makeTransactionImportChange, makeTransactionSnapshot } from '../../../../test/support/spending-factories';
import {
    categoryMatches,
    collectHandoverExternalIds,
    collectRestoreExternalIds,
    contentMatches,
    countHandoversByImport,
    externalIdOwnerMap,
    followersMapOf,
    followersToRepoint,
    groupChangesByTransaction,
    isExternalIdTaken,
    isInactiveImport,
    isVisibleImportUpdate,
    matchedSnapshotOf,
    planHandover,
    planRestore,
    planSplice,
    repointedBeforeState,
    snapshotCategoriesEqual,
    snapshotOfRow,
    snapshotsEqual,
    splitHandovers,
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

describe('isVisibleImportUpdate', () => {
    const beforeState = makeTransactionSnapshot({ amountMinor: -5000, date: '2026-09-10', description: 'CAFE', categoryId: null });

    it.each([{ amountMinor: -6500 }, { date: '2026-09-11' }, { description: 'PADARIA' }, { categoryId: 'food' }])(
        'conta alteração de %o',
        (patch) => {
            const change = makeTransactionImportChange({ beforeState, afterState: { ...beforeState, ...patch } });
            expect(isVisibleImportUpdate(change)).toBe(true);
        }
    );

    it('ignora troca de identidade e vínculos sem atualização', () => {
        const identity = makeTransactionImportChange({ beforeState, afterState: { ...beforeState, externalId: 'ofx:other' } });
        expect(isVisibleImportUpdate(identity)).toBe(false);
        expect(isVisibleImportUpdate(makeTransactionImportChange({ kind: 'matched' }))).toBe(false);
    });
});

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
        const keptCategory = updatedSnapshotOf('ofx', row, prepared(), undefined);
        const recategorized = updatedSnapshotOf('ofx', row, prepared(), { categoryId: 'cat-b', source: 'rule', ruleId: 'rule-1' });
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
        expect(snapshotCategoriesEqual(base, keptCategory)).toBe(true);
        expect(snapshotCategoriesEqual(base, recategorized)).toBe(false);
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

        const plan = planRestore(row, change, new Set(['cat-a', 'cat-b']), new Map(), false);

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

    it('zera a categoria automática se a categoria ou regra anterior deixou de existir ou mudou de categoria', () => {
        const beforeMissingCategory = makeTransactionSnapshot({ categoryId: 'cat-gone', categorySource: 'dictionary' });
        const after = makeTransactionSnapshot({ amountMinor: -6500, categoryId: 'cat-b', categorySource: 'dictionary' });
        const row: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:1',
            amountMinor: '-6500',
            categoryId: 'cat-b',
            categorySource: 'dictionary'
        });

        expect(
            planRestore(
                row,
                makeTransactionImportChange({ beforeState: beforeMissingCategory, afterState: after, categoryUpdated: true }),
                new Set(['cat-b']),
                new Map(),
                false
            )
        ).toEqual({
            kind: 'restore',
            patch: expect.objectContaining({ amountMinor: -5000, categoryId: null, categorySource: 'none', ruleId: null })
        });

        const beforeRule = makeTransactionSnapshot({ categoryId: 'cat-a', categorySource: 'rule', ruleId: 'rule-r' });
        const ruleChange = makeTransactionImportChange({ beforeState: beforeRule, afterState: after, categoryUpdated: true });

        expect(planRestore(row, ruleChange, new Set(['cat-a', 'cat-b']), new Map(), false)).toEqual({
            kind: 'restore',
            patch: expect.objectContaining({ amountMinor: -5000, categoryId: null, categorySource: 'none', ruleId: null })
        });
        expect(planRestore(row, ruleChange, new Set(['cat-a', 'cat-b']), new Map([['rule-r', 'cat-other']]), false)).toEqual({
            kind: 'restore',
            patch: expect.objectContaining({ amountMinor: -5000, categoryId: null, categorySource: 'none', ruleId: null })
        });
        expect(planRestore(row, ruleChange, new Set(['cat-a', 'cat-b']), new Map([['rule-r', 'cat-a']]), false)).toEqual({
            kind: 'restore',
            patch: expect.objectContaining({ amountMinor: -5000, categoryId: 'cat-a', categorySource: 'rule', ruleId: 'rule-r' })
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

        const plan = planRestore(row, change, new Set(['cat-a', 'cat-b', 'cat-user']), new Map(), false);

        expect(plan.kind).toBe('restore');
        if (plan.kind === 'restore') {
            expect(plan.patch).toMatchObject({ amountMinor: -5000 });
            expect(plan.patch).not.toHaveProperty('categoryId');
            expect(plan.patch).not.toHaveProperty('categorySource');
        }
    });

    it('pula a linha quando o conteúdo foi alterado depois do lote e devolve noop quando já está igual', () => {
        const before = makeTransactionSnapshot({ amountMinor: -5000 });
        const after = makeTransactionSnapshot({ amountMinor: -6500 });
        const editedRow: Transaction = makeTransaction({ source: 'ofx', externalId: 'ofx:1', amountMinor: '-9999' });
        const sameRow: Transaction = makeTransaction({ source: 'ofx', externalId: 'ofx:1', amountMinor: '-5000' });

        expect(
            planRestore(editedRow, makeTransactionImportChange({ beforeState: before, afterState: after }), new Set(), new Map(), false)
        ).toEqual({
            kind: 'skip'
        });
        expect(
            planRestore(
                sameRow,
                makeTransactionImportChange({ beforeState: before, afterState: before, categoryUpdated: false }),
                new Set(),
                new Map(),
                false
            )
        ).toEqual({ kind: 'noop' });
    });

    it('não troca externalId na restauração quando outro lançamento ativo já usa o identificador', () => {
        const before = makeTransactionSnapshot({ source: 'csv', externalId: 'csv:old', amountMinor: -5000 });
        const after = makeTransactionSnapshot({ source: 'ofx', externalId: 'ofx:1', amountMinor: -6500 });
        const row: Transaction = makeTransaction({ source: 'ofx', externalId: 'ofx:1', amountMinor: '-6500' });
        const change = makeTransactionImportChange({ beforeState: before, afterState: after });

        const free = planRestore(row, change, new Set(), new Map(), false);
        const taken = planRestore(row, change, new Set(), new Map(), true);

        expect(free).toEqual({ kind: 'restore', patch: expect.objectContaining({ source: 'csv', externalId: 'csv:old' }) });
        expect(taken.kind).toBe('restore');
        if (taken.kind === 'restore') {
            expect(taken.patch).toMatchObject({ source: 'csv', amountMinor: -5000 });
            expect(taken.patch).not.toHaveProperty('externalId');
        }
    });
});

describe('planSplice', () => {
    it('mantém o beforeState de C intacto quando houve edição manual no meio entre B e C', () => {
        const snapA = makeTransactionSnapshot({ amountMinor: -5000 });
        const snapB = makeTransactionSnapshot({ amountMinor: -6500 });
        const snapManual = makeTransactionSnapshot({ amountMinor: -9900 });
        const snapC = makeTransactionSnapshot({ amountMinor: -8000 });
        const chgB = makeTransactionImportChange({ beforeState: snapA, afterState: snapB, kind: 'updated' });
        const chgC = makeTransactionImportChange({ beforeState: snapManual, afterState: snapC, kind: 'updated' });
        const row: Transaction = makeTransaction({ amountMinor: '-8000' });

        expect(planSplice(row, chgB, chgC, false, false)).toEqual({ kind: 'keep' });
    });

    it('promove C preservando identidade/data/descrição de C e respeitando edição manual ou atualização posterior', () => {
        const snapA = makeTransactionSnapshot({
            source: 'ofx',
            externalId: 'ofx:F1',
            date: '2026-09-10',
            amountMinor: -5000,
            description: 'UBER *TRIP'
        });
        const snapB = makeTransactionSnapshot({
            source: 'ofx',
            externalId: 'ofx:F1',
            date: '2026-09-10',
            amountMinor: -6500,
            description: 'UBER *TRIP B'
        });
        const snapC = makeTransactionSnapshot({
            source: 'csv',
            externalId: 'csv:nubank:X',
            date: '2026-09-11',
            amountMinor: -6500,
            description: 'Uber',
            normalizedDescription: 'UBER'
        });
        const chgB = makeTransactionImportChange({ beforeState: snapA, afterState: snapB, kind: 'updated', categoryUpdated: true });
        const chgC = makeTransactionImportChange({ beforeState: snapB, afterState: snapC, kind: 'matched', categoryUpdated: false });
        const rowAtB: Transaction = makeTransaction({
            source: 'ofx',
            externalId: 'ofx:F1',
            date: new Date(2026, 8, 10),
            amountMinor: '-6500',
            description: 'UBER *TRIP B',
            normalizedDescription: 'COMPRA'
        });
        const rowEdited: Transaction = makeTransaction({ ...rowAtB, amountMinor: '-9900' });

        expect(planSplice(rowAtB, chgB, chgC, false, false)).toEqual({
            kind: 'promote',
            beforeState: snapA,
            categoryUpdated: true,
            rowPatch: expect.objectContaining({
                source: 'csv',
                externalId: 'csv:nubank:X',
                date: '2026-09-11',
                amountMinor: -6500,
                description: 'Uber'
            }),
            changedContent: true,
            repointFollowers: true
        });
        expect(planSplice(rowAtB, chgB, chgC, true, false)).toEqual({
            kind: 'promote',
            beforeState: snapA,
            categoryUpdated: true,
            rowPatch: null,
            changedContent: false,
            repointFollowers: true
        });
        expect(planSplice(rowEdited, chgB, chgC, false, false)).toEqual({
            kind: 'promote',
            beforeState: snapA,
            categoryUpdated: true,
            rowPatch: null,
            changedContent: false,
            repointFollowers: false
        });
    });
});

describe('planHandover', () => {
    it('transfere importId e identidade em atualização de outro arquivo sem mudar conteúdo, e respeita atualização posterior', () => {
        const row: Transaction = makeTransaction({ source: 'csv', externalId: 'csv:h1', amountMinor: '-6500' });
        const updatedSame = makeTransactionImportChange({
            importId: 'imp-b',
            kind: 'updated',
            afterState: makeTransactionSnapshot({ source: 'csv', externalId: 'csv:h1', amountMinor: -6500 })
        });
        const updatedCross = makeTransactionImportChange({
            importId: 'imp-b',
            kind: 'updated',
            afterState: makeTransactionSnapshot({ source: 'ofx', externalId: 'ofx:F0', amountMinor: -6500 })
        });
        const matched = makeTransactionImportChange({
            importId: 'imp-b',
            kind: 'matched',
            beforeState: makeTransactionSnapshot({ description: 'UBER *TRIP' }),
            afterState: makeTransactionSnapshot({ source: 'csv', externalId: 'csv:1', description: 'Uber' })
        });

        expect(planHandover(row, updatedSame, false, false)).toEqual({
            patch: { importId: 'imp-b' },
            changedContent: false,
            skipped: false
        });
        expect(planHandover(row, updatedCross, false, false)).toEqual({
            patch: { importId: 'imp-b', source: 'ofx', externalId: 'ofx:F0' },
            changedContent: false,
            skipped: false
        });
        expect(planHandover(row, updatedCross, false, true)).toEqual({
            patch: { importId: 'imp-b', source: 'ofx' },
            changedContent: false,
            skipped: false
        });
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

describe('import-undo auxiliares de cadeia e lote', () => {
    it('classifica lotes inativos, separa entregas em lote das individuais e conta quem recebe', () => {
        expect(isInactiveImport('undone')).toBe(true);
        expect(isInactiveImport('failed')).toBe(true);
        expect(isInactiveImport('processing')).toBe(false);
        expect(isInactiveImport('completed')).toBe(false);

        const same = makeTransactionSnapshot({ externalId: 'ofx:2' });
        const r1 = makeTransaction({ id: 't1', source: 'ofx', externalId: 'ofx:1' });
        const r2 = makeTransaction({ id: 't2', source: 'ofx', externalId: 'ofx:2' });
        const r3 = makeTransaction({ id: 't3', source: 'ofx', externalId: 'ofx:3' });
        const cOwn = makeTransactionImportChange({ id: 'c0', importId: 'imp-a', transactionId: 't1' });
        const cSame = makeTransactionImportChange({
            id: 'c1',
            importId: 'imp-b',
            transactionId: 't2',
            kind: 'matched',
            beforeState: same,
            afterState: same
        });
        const cDiff = makeTransactionImportChange({
            id: 'c2',
            importId: 'imp-b',
            transactionId: 't3',
            kind: 'matched',
            beforeState: same,
            afterState: makeTransactionSnapshot({ source: 'csv', externalId: 'csv:3' })
        });
        const cUpdated = makeTransactionImportChange({
            id: 'c3',
            importId: 'imp-c',
            transactionId: 't3',
            kind: 'updated',
            beforeState: same
        });
        const cEdited = makeTransactionImportChange({
            id: 'c4',
            importId: 'imp-d',
            transactionId: 't3',
            kind: 'updated',
            beforeState: makeTransactionSnapshot({ amountMinor: -9900 })
        });

        const grouped = groupChangesByTransaction([cOwn, cSame, cDiff, cUpdated, cEdited], 'imp-a');
        const split = splitOwnedRows([r1, r2, r3], grouped);
        const groups = splitHandovers(split.toHandOver);
        const followers = followersMapOf(grouped);

        expect(split.toDeleteIds).toEqual(['t1']);
        expect(groups.bulkByImport).toEqual(new Map([['imp-b', ['t2']]]));
        expect(groups.individual.map((item) => item.row.id)).toEqual(['t3']);
        expect(countHandoversByImport(split.toHandOver)).toEqual(new Map([['imp-b', 2]]));
        expect(followersToRepoint([cDiff, cUpdated, cEdited], same).map((entry) => entry.id)).toEqual(['c2', 'c3']);
        expect(followersToRepoint([cEdited], same)).toEqual([]);
        expect(followers.get('c2')?.map((entry) => entry.id)).toEqual(['c3', 'c4']);
        expect(collectHandoverExternalIds(groups.individual)).toEqual(['csv:3']);
        expect(collectRestoreExternalIds([cDiff], followers)).toEqual([]);
        expect(
            collectRestoreExternalIds(
                [
                    makeTransactionImportChange({
                        id: 'u1',
                        beforeState: makeTransactionSnapshot({ externalId: 'csv:old' }),
                        afterState: makeTransactionSnapshot({ externalId: 'ofx:new' })
                    }),
                    makeTransactionImportChange({
                        id: 'u2',
                        beforeState: makeTransactionSnapshot({ externalId: 'ofx:1' }),
                        afterState: makeTransactionSnapshot({ externalId: 'ofx:1' })
                    })
                ],
                new Map([
                    [
                        'u2',
                        [
                            makeTransactionImportChange({
                                kind: 'matched',
                                afterState: makeTransactionSnapshot({ externalId: 'csv:promoted' })
                            })
                        ]
                    ]
                ])
            )
        ).toEqual(['csv:old', 'csv:promoted']);
        expect(
            repointedBeforeState(
                makeTransactionSnapshot({ categoryId: 'cat-user', categorySource: 'user', ruleId: null }),
                makeTransactionSnapshot({ description: 'NOVA', categoryId: 'cat-old', categorySource: 'dictionary', ruleId: null })
            )
        ).toMatchObject({ description: 'NOVA', categoryId: 'cat-user', categorySource: 'user' });

        const owners = externalIdOwnerMap([r1, r2]);
        expect(isExternalIdTaken(owners, 'ofx:2', 't1')).toBe(true);
        expect(isExternalIdTaken(owners, 'ofx:1', 't1')).toBe(false);
        updateTakenOwners(owners, r1, { externalId: 'csv:1' });
        expect(owners.get('ofx:1')).toBeUndefined();
        expect(owners.get('csv:1')).toBe('t1');
    });
});

import { describe, expect, it } from 'vitest';
import { makeRule, makeTransaction } from '../../../../test/support/spending-factories';
import { buildCategoryUndoSnapshot, CategoryUndoSnapshot, checkRevertConflicts, parseCategoryUndoSnapshot } from './category-undo';
import { REVERT_CONFLICT_REASONS } from './transactions.types';

describe('category-undo', () => {
    const beforeRow = makeTransaction({
        id: 'tx-1',
        categoryId: 'cat-old',
        categorySource: 'provider',
        ruleId: null
    });
    const afterRow = makeTransaction({
        id: 'tx-1',
        categoryId: 'cat-new',
        categorySource: 'user',
        ruleId: null
    });
    const createdRule = makeRule({
        id: 'rule-1',
        categoryId: 'cat-new',
        label: 'CINE BISTRO',
        appliesTo: 'out',
        updatedAt: new Date('2027-01-02T12:00:00.000Z')
    });
    const previousRule = makeRule({
        id: 'rule-1',
        categoryId: 'cat-old',
        label: 'Cine',
        appliesTo: 'in',
        updatedAt: new Date('2027-01-01T12:00:00.000Z')
    });

    it('monta e analisa snapshot sem regra, com regra criada e com regra atualizada', () => {
        const noRule: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            null
        );
        const withCreated: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-2',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: null }
        );
        const withUpdated: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-3',
            true,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: { ...createdRule, appliesTo: 'any' }, previous: previousRule }
        );

        expect(parseCategoryUndoSnapshot(noRule)).toEqual(noRule);
        expect(withCreated.rule).toEqual({
            action: 'created',
            ruleId: 'rule-1',
            before: null,
            after: { categoryId: 'cat-new', label: 'CINE BISTRO', appliesTo: 'out', updatedAt: '2027-01-02T12:00:00.000Z' }
        });
        expect(withUpdated.rule).toMatchObject({
            action: 'updated',
            ruleId: 'rule-1',
            before: { categoryId: 'cat-old', label: 'Cine', appliesTo: 'in' },
            after: { appliesTo: 'any' }
        });
        expect(parseCategoryUndoSnapshot(null)).toBeNull();
        expect(parseCategoryUndoSnapshot({ invalid: true })).toBeNull();
    });

    it('libera a reversão quando lançamento, regra e destino anterior batem', () => {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: null }
        );

        const conflict = checkRevertConflicts(undo, {
            row: afterRow,
            correctionId: 'corr-1',
            currentRule: createdRule,
            activeCategoryIds: new Set(['cat-old', 'cat-new']),
            previousRule: null
        });

        expect(conflict).toBeNull();
    });

    it('libera quando o lançamento vinha da mesma regra que a correção atualizou', () => {
        const rowFromRule = makeTransaction({ id: 'tx-1', categoryId: 'cat-old', categorySource: 'rule', ruleId: 'rule-1' });
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            rowFromRule,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: previousRule }
        );

        const conflict = checkRevertConflicts(undo, {
            row: afterRow,
            correctionId: 'corr-1',
            currentRule: createdRule,
            activeCategoryIds: new Set(['cat-old', 'cat-new']),
            previousRule: createdRule
        });

        expect(conflict).toBeNull();
    });

    it('acusa conflito quando o snapshot não existe ou pertence a outra correção', () => {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-2',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            null
        );
        const base = {
            row: afterRow,
            correctionId: 'corr-1',
            currentRule: null,
            activeCategoryIds: new Set(['cat-old']),
            previousRule: null
        };

        expect(checkRevertConflicts(null, base)).toBe(REVERT_CONFLICT_REASONS.correctionSuperseded);
        expect(checkRevertConflicts(undo, base)).toBe(REVERT_CONFLICT_REASONS.correctionSuperseded);
    });

    it('acusa conflito quando o lançamento mudou depois da correção', () => {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            null
        );

        const conflict = checkRevertConflicts(undo, {
            row: makeTransaction({ id: 'tx-1', categoryId: 'cat-other', categorySource: 'user', ruleId: null }),
            correctionId: 'corr-1',
            currentRule: null,
            activeCategoryIds: new Set(['cat-old']),
            previousRule: null
        });

        expect(conflict).toBe(REVERT_CONFLICT_REASONS.transactionChanged);
    });

    it('acusa conflito quando a regra criada ou alterada foi removida ou modificada depois', () => {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: null }
        );
        const active = new Set(['cat-old', 'cat-new']);

        expect(
            checkRevertConflicts(undo, {
                row: afterRow,
                correctionId: 'corr-1',
                currentRule: null,
                activeCategoryIds: active,
                previousRule: null
            })
        ).toBe(REVERT_CONFLICT_REASONS.ruleChanged);
        expect(
            checkRevertConflicts(undo, {
                row: afterRow,
                correctionId: 'corr-1',
                currentRule: { ...createdRule, categoryId: 'cat-other' },
                activeCategoryIds: active,
                previousRule: null
            })
        ).toBe(REVERT_CONFLICT_REASONS.ruleChanged);
        expect(
            checkRevertConflicts(undo, {
                row: afterRow,
                correctionId: 'corr-1',
                currentRule: { ...createdRule, updatedAt: new Date('2027-01-02T12:00:01.000Z') },
                activeCategoryIds: active,
                previousRule: null
            })
        ).toBe(REVERT_CONFLICT_REASONS.ruleChanged);
    });

    it('acusa conflito quando a categoria anterior ou outra regra anterior deixou de bater', () => {
        const rowWithOtherRule = makeTransaction({ id: 'tx-1', categoryId: 'cat-old', categorySource: 'rule', ruleId: 'rule-other' });
        const noRuleUndo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            rowWithOtherRule,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            null
        );
        const updatedRuleUndo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            makeTransaction({ id: 'tx-1', categoryId: null, categorySource: 'none', ruleId: null }),
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: previousRule }
        );

        expect(
            checkRevertConflicts(noRuleUndo, {
                row: afterRow,
                correctionId: 'corr-1',
                currentRule: null,
                activeCategoryIds: new Set(['cat-new']),
                previousRule: null
            })
        ).toBe(REVERT_CONFLICT_REASONS.previousCategoryMissing);
        expect(
            checkRevertConflicts(updatedRuleUndo, {
                row: afterRow,
                correctionId: 'corr-1',
                currentRule: createdRule,
                activeCategoryIds: new Set(['cat-new']),
                previousRule: null
            })
        ).toBe(REVERT_CONFLICT_REASONS.previousCategoryMissing);
        expect(
            checkRevertConflicts(noRuleUndo, {
                row: afterRow,
                correctionId: 'corr-1',
                currentRule: null,
                activeCategoryIds: new Set(['cat-old']),
                previousRule: makeRule({ id: 'rule-other', categoryId: 'cat-different' })
            })
        ).toBe(REVERT_CONFLICT_REASONS.previousRuleChanged);
    });
});

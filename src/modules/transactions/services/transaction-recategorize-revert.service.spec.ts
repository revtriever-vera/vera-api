import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCategory, makeFinancialAccount, makeRule, makeTransaction } from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { CategoryReaderService } from '../../spending-categories/services/category-reader.service';
import { CategoryRule, CategoryRuleService } from '../../spending-categories/services/category-rule.service';
import { buildCategoryUndoSnapshot, CategoryUndoSnapshot } from '../domain/category-undo';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { CategoryRevertConflictError, TransactionNotFoundError } from '../domain/transactions.errors';
import { REVERT_CONFLICT_REASONS, Transaction } from '../domain/transactions.types';
import { TransactionRecategorizeRevertService } from './transaction-recategorize-revert.service';
import { TransactionViewService } from './transaction-view.service';
import { TransactionsLogService } from './transactions-log.service';
import { TransactionsMetricsService } from './transactions-metrics.service';
import { TransactionsRecategorizationDriver } from './transactions-recategorization.driver';
import { TransactionsRecurringService } from './transactions-recurring.service';

interface Built {
    readonly service: TransactionRecategorizeRevertService;
    readonly lockCompany: ReturnType<typeof vi.fn>;
    readonly patch: ReturnType<typeof vi.fn>;
    readonly findRuleById: ReturnType<typeof vi.fn>;
    readonly removeRule: ReturnType<typeof vi.fn>;
    readonly restoreRule: ReturnType<typeof vi.fn>;
    readonly recategorize: ReturnType<typeof vi.fn>;
    readonly revertedLog: ReturnType<typeof vi.fn>;
    readonly metric: ReturnType<typeof vi.fn>;
}

interface BuildOptions {
    readonly current: Transaction;
    readonly rulesById?: ReadonlyMap<string, CategoryRule>;
    readonly activeCategoryIds?: readonly string[];
    readonly restoredRule?: CategoryRule | null;
}

function build(options: BuildOptions): Built {
    const lockCompany: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const patch: ReturnType<typeof vi.fn> = vi
        .fn()
        .mockImplementation((id: string, values: object) => Promise.resolve({ ...options.current, id, ...values }));
    const rulesById: ReadonlyMap<string, CategoryRule> = options.rulesById ?? new Map<string, CategoryRule>();
    const findRuleById: ReturnType<typeof vi.fn> = vi.fn().mockImplementation((id: string) => Promise.resolve(rulesById.get(id) ?? null));
    const removeRule: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const defaultRestored: CategoryRule = makeRule({ id: 'rule-1', categoryId: 'cat-old' });
    const restoredRule: CategoryRule | null = options.restoredRule === undefined ? defaultRestored : options.restoredRule;
    const restoreRule: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(restoredRule);
    const recategorize: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(0);
    const revertedLog: ReturnType<typeof vi.fn> = vi.fn();
    const metric: ReturnType<typeof vi.fn> = vi.fn();
    const activeIds: readonly string[] = options.activeCategoryIds ?? ['cat-old', 'cat-new'];
    const service: TransactionRecategorizeRevertService = new TransactionRecategorizeRevertService(
        {
            lockCompany,
            require: vi
                .fn()
                .mockImplementation((id: string) =>
                    id === 'missing' ? Promise.reject(new TransactionNotFoundError(id)) : Promise.resolve(options.current)
                ),
            patch
        } as unknown as TransactionDomain,
        {
            listForCompany: vi.fn().mockResolvedValue(activeIds.map((id: string) => makeCategory({ id })))
        } as unknown as CategoryReaderService,
        {
            findById: findRuleById,
            removeFromCorrection: removeRule,
            restoreFromCorrection: restoreRule
        } as unknown as CategoryRuleService,
        { recategorize } as unknown as TransactionsRecategorizationDriver,
        { reverted: revertedLog } as unknown as TransactionsLogService,
        { recategorized: metric } as unknown as TransactionsMetricsService,
        new TransactionViewService(
            {
                findByIds: vi.fn().mockResolvedValue([makeFinancialAccount({ name: 'Itaú', id: options.current.accountId })])
            } as unknown as FinancialAccountDomain,
            { markedIn: vi.fn().mockResolvedValue(new Set<string>()) } as unknown as TransactionsRecurringService
        )
    );
    return { service, lockCompany, patch, findRuleById, removeRule, restoreRule, recategorize, revertedLog, metric };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('TransactionRecategorizeRevertService', () => {
    const beforeRow: Transaction = makeTransaction({ id: 't1', categoryId: 'cat-old', categorySource: 'provider', ruleId: null });
    const createdRule: CategoryRule = makeRule({
        id: 'rule-1',
        categoryId: 'cat-new',
        label: 'CINE BISTRO',
        appliesTo: 'out',
        updatedAt: new Date('2027-01-02T12:00:00.000Z')
    });
    const oldRule: CategoryRule = makeRule({
        id: 'rule-1',
        categoryId: 'cat-old',
        label: 'Cine',
        appliesTo: 'out',
        updatedAt: new Date('2027-01-01T12:00:00.000Z')
    });

    it('reverte correção sem regra devolvendo categoria e origem anteriores e limpando categoryUndo', async () => {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            null
        );
        const current: Transaction = makeTransaction({
            id: 't1',
            categoryId: 'cat-new',
            categorySource: 'user',
            ruleId: null,
            categoryUndo: undo
        });
        const built: Built = build({ current });

        const result = await built.service.revert('t1', { correctionId: 'corr-1' });

        expect(built.lockCompany).toHaveBeenCalledTimes(1);
        expect(built.removeRule).not.toHaveBeenCalled();
        expect(built.restoreRule).not.toHaveBeenCalled();
        expect(built.recategorize).not.toHaveBeenCalled();
        expect(built.patch).toHaveBeenCalledWith('t1', {
            categoryId: 'cat-old',
            categorySource: 'provider',
            ruleId: null,
            categoryUndo: null
        });
        expect(result).toMatchObject({
            rule: null,
            ruleAction: 'none',
            transaction: { id: 't1', categoryId: 'cat-old', categorySource: 'provider', ruleId: null }
        });
        expect(built.revertedLog).toHaveBeenCalledWith('t1', 'none');
        expect(built.metric).toHaveBeenCalledWith('revert', 1);
    });

    it('reverte correção que criou regra: apaga a regra, limpa referências dela e restaura o lançamento', async () => {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            makeTransaction({ id: 't1', categoryId: null, categorySource: 'none', ruleId: null }),
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: null }
        );
        const current: Transaction = makeTransaction({
            id: 't1',
            categoryId: 'cat-new',
            categorySource: 'user',
            ruleId: null,
            categoryUndo: undo
        });
        const built: Built = build({ current, rulesById: new Map([['rule-1', createdRule]]) });

        const result = await built.service.revert('t1', { correctionId: 'corr-1' });

        expect(built.removeRule).toHaveBeenCalledWith('rule-1');
        expect(built.recategorize).toHaveBeenCalledWith({ kind: 'rule_removed', ruleId: 'rule-1' });
        expect(built.patch).toHaveBeenCalledWith('t1', {
            categoryId: null,
            categorySource: 'none',
            ruleId: null,
            categoryUndo: null
        });
        expect(result).toMatchObject({ rule: null, ruleAction: 'removed' });
        expect(built.revertedLog).toHaveBeenCalledWith('t1', 'removed');
    });

    it('reverte regra trocada com applyToPast false restaurando a regra sem varrer o passado', async () => {
        const rowFromRule: Transaction = makeTransaction({ id: 't1', categoryId: 'cat-old', categorySource: 'rule', ruleId: 'rule-1' });
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            rowFromRule,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: oldRule }
        );
        const current: Transaction = makeTransaction({
            id: 't1',
            categoryId: 'cat-new',
            categorySource: 'user',
            ruleId: null,
            categoryUndo: undo
        });
        const built: Built = build({ current, rulesById: new Map([['rule-1', createdRule]]), restoredRule: oldRule });

        const result = await built.service.revert('t1', { correctionId: 'corr-1' });

        expect(built.restoreRule).toHaveBeenCalledWith('rule-1', { categoryId: 'cat-old', label: 'Cine', appliesTo: 'out' });
        expect(built.recategorize).not.toHaveBeenCalled();
        expect(built.patch).toHaveBeenCalledWith('t1', {
            categoryId: 'cat-old',
            categorySource: 'rule',
            ruleId: 'rule-1',
            categoryUndo: null
        });
        expect(result).toMatchObject({ ruleAction: 'restored', rule: { id: 'rule-1', categoryId: 'cat-old', label: 'Cine' } });
    });

    it('reverte regra trocada com applyToPast true recategorizando o passado de volta pela regra restaurada', async () => {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            true,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: oldRule }
        );
        const current: Transaction = makeTransaction({
            id: 't1',
            categoryId: 'cat-new',
            categorySource: 'user',
            ruleId: null,
            categoryUndo: undo
        });
        const built: Built = build({ current, rulesById: new Map([['rule-1', createdRule]]), restoredRule: oldRule });

        await built.service.revert('t1', { correctionId: 'corr-1' });

        expect(built.recategorize).toHaveBeenCalledWith({ kind: 'rule_saved', ruleId: 'rule-1' });
    });

    it('consulta outra regra anterior quando o lançamento vinha de uma regra diferente', async () => {
        const otherRule: CategoryRule = makeRule({ id: 'rule-other', categoryId: 'cat-old' });
        const rowWithOtherRule: Transaction = makeTransaction({
            id: 't1',
            categoryId: 'cat-old',
            categorySource: 'rule',
            ruleId: 'rule-other'
        });
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            rowWithOtherRule,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            null
        );
        const current: Transaction = makeTransaction({
            id: 't1',
            categoryId: 'cat-new',
            categorySource: 'user',
            ruleId: null,
            categoryUndo: undo
        });
        const built: Built = build({ current, rulesById: new Map([['rule-other', otherRule]]) });

        await built.service.revert('t1', { correctionId: 'corr-1' });

        expect(built.findRuleById).toHaveBeenCalledWith('rule-other');
        expect(built.patch).toHaveBeenCalledWith('t1', {
            categoryId: 'cat-old',
            categorySource: 'rule',
            ruleId: 'rule-other',
            categoryUndo: null
        });
    });

    it('devolve 409 sem gravar quando não há estado salvo, outra correção passou na frente ou a regra mudou', async () => {
        const noUndo: Built = build({ current: makeTransaction({ id: 't1', categoryUndo: null }) });
        await expect(noUndo.service.revert('t1', { correctionId: 'corr-1' })).rejects.toMatchObject({
            code: 'transactions.category_revert_conflict',
            status: 409,
            meta: { reason: REVERT_CONFLICT_REASONS.correctionSuperseded }
        });
        expect(noUndo.patch).not.toHaveBeenCalled();

        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(
            'corr-1',
            false,
            beforeRow,
            { categoryId: 'cat-new', categorySource: 'user', ruleId: null },
            { rule: createdRule, previous: null }
        );
        const changedRule: Built = build({
            current: makeTransaction({ id: 't1', categoryId: 'cat-new', categorySource: 'user', ruleId: null, categoryUndo: undo }),
            rulesById: new Map([['rule-1', { ...createdRule, categoryId: 'cat-third' }]])
        });
        await expect(changedRule.service.revert('t1', { correctionId: 'corr-1' })).rejects.toBeInstanceOf(CategoryRevertConflictError);
        expect(changedRule.removeRule).not.toHaveBeenCalled();
        expect(changedRule.patch).not.toHaveBeenCalled();
    });

    it('propaga 404 para transação inexistente', async () => {
        const built: Built = build({ current: beforeRow });

        await expect(built.service.revert('missing', { correctionId: 'corr-1' })).rejects.toBeInstanceOf(TransactionNotFoundError);
    });
});

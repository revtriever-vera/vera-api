import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCategory, makeFinancialAccount, makeRule, makeTransaction } from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { CategoryReaderService } from '../../spending-categories/services/category-reader.service';
import { CategoryRule, CategoryRuleService } from '../../spending-categories/services/category-rule.service';
import { TransactionCategorizerService } from '../../spending-categories/services/transaction-categorizer.service';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { TransactionNotFoundError } from '../domain/transactions.errors';
import { Transaction } from '../domain/transactions.types';
import { TransactionViewService } from './transaction-view.service';
import { TransactionsRecurringService } from './transactions-recurring.service';
import { TransactionsLogService } from './transactions-log.service';
import { TransactionsMetricsService } from './transactions-metrics.service';
import { TransactionsRecategorizationDriver } from './transactions-recategorization.driver';
import { TransactionRecategorizeService } from './transaction-recategorize.service';

interface Built {
    readonly application: TransactionRecategorizeService;
    readonly lockCompany: ReturnType<typeof vi.fn>;
    readonly patch: ReturnType<typeof vi.fn>;
    readonly upsert: ReturnType<typeof vi.fn>;
    readonly recategorize: ReturnType<typeof vi.fn>;
    readonly categorize: ReturnType<typeof vi.fn>;
    readonly recategorizedLog: ReturnType<typeof vi.fn>;
    readonly groupLog: ReturnType<typeof vi.fn>;
}

function build(current: Transaction, kind: string = 'expense', previousRule: CategoryRule | null = null): Built {
    const lockCompany: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const patch: ReturnType<typeof vi.fn> = vi
        .fn()
        .mockImplementation((id: string, values: object) => Promise.resolve({ ...current, id, ...values }));
    const savedRule: CategoryRule = makeRule({ id: 'rule-1', matchType: 'counterparty', label: 'Maria Souza', appliesTo: 'out' });
    const upsert: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue({ rule: savedRule, previous: previousRule });
    const recategorize: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(3);
    const categorize: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue({ categoryId: 'auto', source: 'dictionary', ruleId: null });
    const recategorizedLog: ReturnType<typeof vi.fn> = vi.fn();
    const groupLog: ReturnType<typeof vi.fn> = vi.fn();
    const application: TransactionRecategorizeService = new TransactionRecategorizeService(
        {
            lockCompany,
            newId: vi.fn().mockReturnValue('corr-1'),
            require: vi
                .fn()
                .mockImplementation((id: string) =>
                    id === 'missing' ? Promise.reject(new TransactionNotFoundError(id)) : Promise.resolve(current)
                ),
            findUncategorizedOfGroup: vi.fn().mockResolvedValue(current),
            patch
        } as unknown as TransactionDomain,
        {
            requireById: vi.fn().mockImplementation((id: string) => Promise.resolve(makeCategory({ id, kind })))
        } as unknown as CategoryReaderService,
        { upsertFromCorrectionWithBefore: upsert } as unknown as CategoryRuleService,
        { categorize } as unknown as TransactionCategorizerService,
        { recategorize } as unknown as TransactionsRecategorizationDriver,
        { recategorized: recategorizedLog, groupCategorized: groupLog } as unknown as TransactionsLogService,
        { recategorized: vi.fn() } as unknown as TransactionsMetricsService,
        new TransactionViewService(
            {
                findByIds: vi.fn().mockResolvedValue([makeFinancialAccount({ name: 'Itaú', id: current.accountId })])
            } as unknown as FinancialAccountDomain,
            { markedIn: vi.fn().mockResolvedValue(new Set<string>([current.id])) } as unknown as TransactionsRecurringService
        )
    );
    return { application, lockCompany, patch, upsert, recategorize, categorize, recategorizedLog, groupLog };
}

function recordedUndo(patch: ReturnType<typeof vi.fn>): unknown {
    const arg: { categoryUndo: string } = patch.mock.calls[0]?.[1] as { categoryUndo: string };
    return JSON.parse(arg.categoryUndo);
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('TransactionRecategorizeService', () => {
    const outgoing: Transaction = makeTransaction({
        id: 't1',
        amountMinor: '-45000',
        normalizedDescription: 'MARIA SOUZA',
        counterpartyKey: 'k'.repeat(64),
        counterpartyName: 'Maria Souza',
        categoryId: 'cat-before',
        categorySource: 'provider'
    });

    it('grava a categoria do usuário sem criar regra quando a regra não foi pedida, guarda o desfazer e trava a empresa', async () => {
        const built: Built = build(outgoing);

        const saved = await built.application.recategorize('t1', { categoryId: 'cat-1' });

        expect(built.lockCompany).toHaveBeenCalledTimes(1);
        expect(built.patch).toHaveBeenCalledWith('t1', {
            categoryId: 'cat-1',
            categorySource: 'user',
            ruleId: null,
            categoryUndo: expect.any(String)
        });
        expect(recordedUndo(built.patch)).toEqual({
            id: 'corr-1',
            applyToPast: true,
            before: { categoryId: 'cat-before', categorySource: 'provider', ruleId: null },
            after: { categoryId: 'cat-1', categorySource: 'user', ruleId: null },
            rule: null
        });
        expect(built.upsert).not.toHaveBeenCalled();
        expect(saved).toMatchObject({
            rule: null,
            recategorized: 0,
            correctionId: 'corr-1',
            transaction: { accountName: 'Itaú', categorySource: 'user', isRecurring: true }
        });
    });

    it('com regra de favorecido sem applyToPast cria a regra, aplica ao passado pela porta e devolve a contagem', async () => {
        const built: Built = build(outgoing);

        const saved = await built.application.recategorize('t1', { categoryId: 'cat-1', rule: { scope: 'counterparty' } });

        expect(built.upsert).toHaveBeenCalledWith({
            matchType: 'counterparty',
            pattern: 'k'.repeat(64),
            label: 'Maria Souza',
            appliesTo: 'out',
            categoryId: 'cat-1',
            isSample: false
        });
        expect(built.recategorize).toHaveBeenCalledWith({ kind: 'rule_saved', ruleId: 'rule-1' });
        expect(saved.recategorized).toBe(3);
        expect(saved.correctionId).toBe('corr-1');
        expect(saved.rule).toMatchObject({ id: 'rule-1', matchType: 'counterparty', label: 'Maria Souza' });
        expect(built.recategorizedLog).toHaveBeenCalledWith('t1', true, 3);
    });

    it('com applyToPast false grava a regra e o estado anterior sem recategorizar o passado', async () => {
        const existing: CategoryRule = makeRule({ id: 'rule-1', categoryId: 'cat-old', label: 'Antigo', appliesTo: 'out' });
        const built: Built = build(outgoing, 'expense', existing);

        const saved = await built.application.recategorize('t1', {
            categoryId: 'cat-1',
            rule: { scope: 'description', applyToPast: false }
        });

        expect(built.upsert).toHaveBeenCalledWith({
            matchType: 'description',
            pattern: 'MARIA SOUZA',
            label: 'MARIA SOUZA',
            appliesTo: 'out',
            categoryId: 'cat-1',
            isSample: false
        });
        expect(built.recategorize).not.toHaveBeenCalled();
        expect(saved.recategorized).toBe(0);
        expect(built.recategorizedLog).toHaveBeenCalledWith('t1', false, 0);
        expect(recordedUndo(built.patch)).toMatchObject({
            id: 'corr-1',
            applyToPast: false,
            rule: {
                action: 'updated',
                ruleId: 'rule-1',
                before: { categoryId: 'cat-old', label: 'Antigo', appliesTo: 'out' }
            }
        });
    });

    it('a regra criada a partir de uma transação de exemplo nasce marcada como exemplo', async () => {
        const built: Built = build(makeTransaction({ ...outgoing, isSample: true }));

        await built.application.recategorize('t1', { categoryId: 'cat-1', rule: { scope: 'counterparty' } });

        expect(built.upsert).toHaveBeenCalledWith(expect.objectContaining({ isSample: true }));
    });

    it('regra por descrição usa a descrição normalizada como padrão e como rótulo, e entrada vira appliesTo in', async () => {
        const incoming: Transaction = makeTransaction({
            id: 't2',
            amountMinor: '1000',
            normalizedDescription: 'ESTORNO LOJA',
            counterpartyName: null
        });
        const built: Built = build(incoming);

        await built.application.recategorize('t2', { categoryId: 'cat-1', rule: { scope: 'description' } });

        expect(built.upsert).toHaveBeenCalledWith({
            matchType: 'description',
            pattern: 'ESTORNO LOJA',
            label: 'ESTORNO LOJA',
            appliesTo: 'in',
            categoryId: 'cat-1',
            isSample: false
        });
    });

    it('regra de favorecido sem favorecido na transação é recusada antes de gravar', async () => {
        const built: Built = build(makeTransaction({ id: 't3', counterpartyKey: null }));

        await expect(built.application.recategorize('t3', { categoryId: 'cat-1', rule: { scope: 'counterparty' } })).rejects.toMatchObject({
            code: 'categories.invalid_rule'
        });
        expect(built.patch).not.toHaveBeenCalled();
        expect(built.upsert).not.toHaveBeenCalled();
    });

    it('regra por descrição vazia depois de normalizar é recusada', async () => {
        const built: Built = build(makeTransaction({ id: 't4', normalizedDescription: '' }));

        await expect(built.application.recategorize('t4', { categoryId: 'cat-1', rule: { scope: 'description' } })).rejects.toMatchObject({
            code: 'categories.invalid_rule'
        });
    });

    it('categoria de renda em saída é recusada antes de gravar regra e em entrada é aceita; gasto em entrada é aceito', async () => {
        const income: Built = build(outgoing, 'income');
        const refund: Built = build(makeTransaction({ id: 't5', amountMinor: '2500' }), 'expense');
        const salary: Built = build(makeTransaction({ id: 't6', amountMinor: '2500' }), 'income');

        await expect(
            income.application.recategorize('t1', { categoryId: 'cat-income', rule: { scope: 'description', applyToPast: false } })
        ).rejects.toMatchObject({
            code: 'transactions.category_kind_mismatch'
        });
        await expect(refund.application.recategorize('t5', { categoryId: 'cat-1' })).resolves.toBeDefined();
        await expect(salary.application.recategorize('t6', { categoryId: 'cat-income' })).resolves.toBeDefined();
        expect(income.patch).not.toHaveBeenCalled();
        expect(income.upsert).not.toHaveBeenCalled();
    });

    it('categoryId nulo volta ao automático pelo categorizador', async () => {
        const built: Built = build(makeTransaction({ id: 't7', categorySource: 'user', categoryId: 'mine' }));

        await built.application.recategorize('t7', { categoryId: null });

        expect(built.categorize).toHaveBeenCalled();
        expect(built.patch).toHaveBeenCalledWith('t7', {
            categoryId: 'auto',
            categorySource: 'dictionary',
            ruleId: null,
            categoryUndo: expect.any(String)
        });
        expect(built.upsert).not.toHaveBeenCalled();
    });

    it('categorizeGroup trava a empresa antes de salvar a regra e recategorizar', async () => {
        const built: Built = build(outgoing);

        const saved = await built.application.categorizeGroup({
            scope: 'description',
            key: 'MARIA SOUZA',
            direction: 'out',
            categoryId: 'cat-1'
        });

        expect(built.lockCompany).toHaveBeenCalledTimes(1);
        expect(saved.recategorized).toBe(3);
        expect(built.groupLog).toHaveBeenCalledWith('description', true, 3);
    });

    it('transação inexistente propaga o 404', async () => {
        const built: Built = build(outgoing);

        await expect(built.application.recategorize('missing', { categoryId: 'cat-1' })).rejects.toBeInstanceOf(TransactionNotFoundError);
    });
});

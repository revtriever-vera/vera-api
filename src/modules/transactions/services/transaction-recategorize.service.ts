import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { CategoryRuleService, UpsertedCorrectionRule } from '../../spending-categories/services/category-rule.service';
import { TransactionCategorizerService } from '../../spending-categories/services/transaction-categorizer.service';
import {
    buildCategoryUndoSnapshot,
    CategoryUndoSnapshot,
    RuleSummary,
    toRuleSummary,
    TransactionCategoryState
} from '../domain/category-undo';
import { TransactionDomain } from '../domain/transaction.domain';
import { CategoryKindMismatchError, InvalidCorrectionRuleError } from '../domain/transactions.errors';
import {
    CATEGORY_ORIGINS,
    CategorizationOutcome,
    Direction,
    DIRECTIONS,
    LABEL_MAX_LENGTH,
    RULE_SCOPES,
    RuleScope,
    Transaction,
    TransactionView
} from '../domain/transactions.types';
import { TransactionViewService } from './transaction-view.service';
import { TransactionsLogService } from './transactions-log.service';
import { TransactionsMetricsService } from './transactions-metrics.service';
import { TransactionsRecategorizationDriver } from './transactions-recategorization.driver';

export type { RuleSummary } from '../domain/category-undo';

type CorrectionInput = Parameters<CategoryRuleService['upsertFromCorrection']>[0];

export interface RecategorizePayload {
    readonly categoryId: string | null;
    readonly rule?: { readonly scope: RuleScope; readonly applyToPast?: boolean } | null;
}

export interface GroupCategorizePayload {
    readonly scope: RuleScope;
    readonly key: string;
    readonly direction: Direction;
    readonly categoryId: string;
}

export interface GroupCategorizedView {
    readonly rule: RuleSummary;
    readonly recategorized: number;
}

export interface RecategorizedView {
    readonly transaction: TransactionView;
    readonly rule: RuleSummary | null;
    readonly recategorized: number;
    readonly correctionId: string;
}

@Injectable()
export class TransactionRecategorizeService {
    public constructor(
        private readonly transactions: TransactionDomain,
        private readonly categories: CategoryReaderService,
        private readonly rules: CategoryRuleService,
        private readonly categorizer: TransactionCategorizerService,
        private readonly driver: TransactionsRecategorizationDriver,
        private readonly logs: TransactionsLogService,
        private readonly metrics: TransactionsMetricsService,
        private readonly views: TransactionViewService
    ) {}

    @UsingTransaction()
    public async recategorize(id: string, payload: RecategorizePayload): Promise<RecategorizedView> {
        await this.transactions.lockCompany();
        const current: Transaction = await this.transactions.require(id);
        const ruleInput: CorrectionInput | null = this.resolveRuleInput(current, payload);
        const nextState: TransactionCategoryState = await this.resolveNextCategory(current, payload.categoryId);
        const applyToPast: boolean = payload.rule?.applyToPast !== false;
        const upserted: UpsertedCorrectionRule | null = await this.saveRule(ruleInput);
        const correctionId: string = this.transactions.newId();
        const updated: Transaction = await this.patchWithUndo(current, nextState, correctionId, applyToPast, upserted);
        const recategorized: number = await this.recategorizePast(upserted, applyToPast);
        this.logs.recategorized(id, upserted?.previous === null, recategorized);
        this.metrics.recategorized('manual', 1);
        return this.buildRecategorizedView(updated, upserted, recategorized, correctionId);
    }

    @UsingTransaction()
    public async categorizeGroup(payload: GroupCategorizePayload): Promise<GroupCategorizedView> {
        await this.transactions.lockCompany();
        if (payload.key.trim().length === 0) {
            throw new InvalidCorrectionRuleError('key_empty');
        }
        const sample: Transaction | null = await this.transactions.findUncategorizedOfGroup(payload);
        if (sample === null) {
            throw new InvalidCorrectionRuleError('group_empty');
        }
        const category: SpendingCategory = await this.categories.requireById(payload.categoryId);
        if (category.kind === 'income' && payload.direction === DIRECTIONS.out) {
            throw new CategoryKindMismatchError(payload.categoryId, sample.id);
        }
        const upserted: UpsertedCorrectionRule = await this.rules.upsertFromCorrectionWithBefore(
            this.ruleInput(sample, payload.scope, payload.categoryId)
        );
        const recategorized: number = await this.driver.recategorize({ kind: 'rule_saved', ruleId: upserted.rule.id });
        this.logs.groupCategorized(payload.scope, upserted.previous === null, recategorized);
        return { rule: toRuleSummary(upserted.rule), recategorized };
    }

    private resolveRuleInput(current: Transaction, payload: RecategorizePayload): CorrectionInput | null {
        const scope: RuleScope | undefined = payload.rule?.scope;
        if (scope === undefined || payload.categoryId === null) {
            return null;
        }
        return this.ruleInput(current, scope, payload.categoryId);
    }

    private async resolveNextCategory(current: Transaction, categoryId: string | null): Promise<TransactionCategoryState> {
        if (categoryId === null) {
            return this.automatic(await this.categorize(current));
        }
        const category: SpendingCategory = await this.categories.requireById(categoryId);
        if (category.kind === 'income' && Number(current.amountMinor) < 0) {
            throw new CategoryKindMismatchError(categoryId, current.id);
        }
        return { categoryId, categorySource: CATEGORY_ORIGINS.user, ruleId: null };
    }

    private async saveRule(ruleInput: CorrectionInput | null): Promise<UpsertedCorrectionRule | null> {
        if (ruleInput === null) {
            return null;
        }
        return this.rules.upsertFromCorrectionWithBefore(ruleInput);
    }

    private async patchWithUndo(
        current: Transaction,
        nextState: TransactionCategoryState,
        correctionId: string,
        applyToPast: boolean,
        upserted: UpsertedCorrectionRule | null
    ): Promise<Transaction> {
        const undo: CategoryUndoSnapshot = buildCategoryUndoSnapshot(correctionId, applyToPast, current, nextState, upserted);
        return this.transactions.patch(current.id, { ...nextState, categoryUndo: JSON.stringify(undo) });
    }

    private async recategorizePast(upserted: UpsertedCorrectionRule | null, applyToPast: boolean): Promise<number> {
        if (upserted === null || !applyToPast) {
            return 0;
        }
        return this.driver.recategorize({ kind: 'rule_saved', ruleId: upserted.rule.id });
    }

    private async buildRecategorizedView(
        updated: Transaction,
        upserted: UpsertedCorrectionRule | null,
        recategorized: number,
        correctionId: string
    ): Promise<RecategorizedView> {
        const [transaction] = await this.views.of([updated]);
        return {
            transaction: transaction as TransactionView,
            rule: upserted === null ? null : toRuleSummary(upserted.rule),
            recategorized,
            correctionId
        };
    }

    private async categorize(current: Transaction): Promise<CategorizationOutcome> {
        return this.categorizer.categorize({
            amountMinor: Number(current.amountMinor),
            normalizedDescription: current.normalizedDescription,
            counterpartyKey: current.counterpartyKey,
            providerCategoryId: current.providerCategoryId
        });
    }

    private automatic(outcome: CategorizationOutcome): TransactionCategoryState {
        return { categoryId: outcome.categoryId, categorySource: outcome.source, ruleId: outcome.ruleId };
    }

    private ruleInput(current: Transaction, scope: RuleScope, categoryId: string): CorrectionInput {
        const isCounterparty: boolean = scope === RULE_SCOPES.counterparty;
        const pattern: string | null = isCounterparty ? current.counterpartyKey : current.normalizedDescription;
        if (pattern === null) {
            throw new InvalidCorrectionRuleError('counterparty_unavailable');
        }
        if (pattern.length === 0) {
            throw new InvalidCorrectionRuleError('description_empty');
        }
        return {
            matchType: scope,
            pattern,
            label: ((isCounterparty ? current.counterpartyName : null) ?? current.normalizedDescription).slice(0, LABEL_MAX_LENGTH),
            appliesTo: Number(current.amountMinor) < 0 ? 'out' : 'in',
            categoryId,
            isSample: current.isSample
        };
    }
}

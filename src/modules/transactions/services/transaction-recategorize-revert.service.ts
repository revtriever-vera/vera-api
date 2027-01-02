import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { CategoryRule, CategoryRuleService } from '../../spending-categories/services/category-rule.service';
import {
    CategoryUndoSnapshot,
    checkRevertConflicts,
    parseCategoryUndoSnapshot,
    RuleBeforeSnapshot,
    RuleSummary,
    RuleUndoSnapshot,
    toRuleSummary
} from '../domain/category-undo';
import { TransactionDomain } from '../domain/transaction.domain';
import { CategoryRevertConflictError } from '../domain/transactions.errors';
import {
    REVERT_CONFLICT_REASONS,
    RevertConflictReason,
    RULE_REVERT_ACTIONS,
    RuleRevertAction,
    Transaction,
    TransactionView
} from '../domain/transactions.types';
import { TransactionViewService } from './transaction-view.service';
import { TransactionsLogService } from './transactions-log.service';
import { TransactionsMetricsService } from './transactions-metrics.service';
import { TransactionsRecategorizationDriver } from './transactions-recategorization.driver';

export interface RevertRecategorizePayload {
    readonly correctionId: string;
}

export interface RevertedRecategorizeView {
    readonly transaction: TransactionView;
    readonly rule: RuleSummary | null;
    readonly ruleAction: RuleRevertAction;
}

interface RevertedRuleResult {
    readonly action: RuleRevertAction;
    readonly rule: RuleSummary | null;
}

@Injectable()
export class TransactionRecategorizeRevertService {
    public constructor(
        private readonly transactions: TransactionDomain,
        private readonly categories: CategoryReaderService,
        private readonly rules: CategoryRuleService,
        private readonly driver: TransactionsRecategorizationDriver,
        private readonly logs: TransactionsLogService,
        private readonly metrics: TransactionsMetricsService,
        private readonly views: TransactionViewService
    ) {}

    @UsingTransaction()
    public async revert(id: string, payload: RevertRecategorizePayload): Promise<RevertedRecategorizeView> {
        await this.transactions.lockCompany();
        const current: Transaction = await this.transactions.require(id);
        const undo: CategoryUndoSnapshot = await this.requireRevertibleUndo(current, payload.correctionId);
        const ruleResult: RevertedRuleResult = await this.revertRule(undo);
        const restored: Transaction = await this.transactions.patch(current.id, {
            categoryId: undo.before.categoryId,
            categorySource: undo.before.categorySource,
            ruleId: undo.before.ruleId,
            categoryUndo: null
        });
        this.logs.reverted(id, ruleResult.action);
        this.metrics.recategorized('revert', 1);
        const [transaction] = await this.views.of([restored]);
        return { transaction: transaction as TransactionView, rule: ruleResult.rule, ruleAction: ruleResult.action };
    }

    private async requireRevertibleUndo(current: Transaction, correctionId: string): Promise<CategoryUndoSnapshot> {
        const undo: CategoryUndoSnapshot | null = parseCategoryUndoSnapshot(current.categoryUndo);
        if (undo === null) {
            throw new CategoryRevertConflictError(current.id, REVERT_CONFLICT_REASONS.correctionSuperseded);
        }
        const currentRule: CategoryRule | null = undo.rule === null ? null : await this.rules.findById(undo.rule.ruleId);
        const previousRule: CategoryRule | null = await this.loadPreviousRule(undo, currentRule);
        const activeCategoryIds: ReadonlySet<string> = await this.loadActiveCategoryIds(undo);
        const conflict: RevertConflictReason | null = checkRevertConflicts(undo, {
            row: current,
            correctionId,
            currentRule,
            activeCategoryIds,
            previousRule
        });
        if (conflict !== null) {
            throw new CategoryRevertConflictError(current.id, conflict);
        }
        return undo;
    }

    private async loadPreviousRule(undo: CategoryUndoSnapshot, currentRule: CategoryRule | null): Promise<CategoryRule | null> {
        const previousRuleId: string | null = undo.before.ruleId;
        if (previousRuleId === null) {
            return null;
        }
        if (undo.rule?.ruleId === previousRuleId) {
            return currentRule;
        }
        return this.rules.findById(previousRuleId);
    }

    private async loadActiveCategoryIds(undo: CategoryUndoSnapshot): Promise<ReadonlySet<string>> {
        const needsCheck: boolean = undo.before.categoryId !== null || undo.rule?.action === 'updated';
        if (!needsCheck) {
            return new Set<string>();
        }
        const categories: readonly SpendingCategory[] = await this.categories.listForCompany();
        return new Set<string>(categories.map((category: SpendingCategory): string => category.id));
    }

    private async revertRule(undo: CategoryUndoSnapshot): Promise<RevertedRuleResult> {
        if (undo.rule === null) {
            return { action: RULE_REVERT_ACTIONS.none, rule: null };
        }
        if (undo.rule.action === 'created') {
            await this.rules.removeFromCorrection(undo.rule.ruleId);
            await this.driver.recategorize({ kind: 'rule_removed', ruleId: undo.rule.ruleId });
            return { action: RULE_REVERT_ACTIONS.removed, rule: null };
        }
        return this.restoreUpdatedRule(undo.rule, undo.applyToPast);
    }

    private async restoreUpdatedRule(ruleUndo: RuleUndoSnapshot, applyToPast: boolean): Promise<RevertedRuleResult> {
        const before: RuleBeforeSnapshot | null = ruleUndo.before;
        const restored: CategoryRule | null = before === null ? null : await this.rules.restoreFromCorrection(ruleUndo.ruleId, before);
        if (applyToPast && restored !== null) {
            await this.driver.recategorize({ kind: 'rule_saved', ruleId: restored.id });
        }
        return { action: RULE_REVERT_ACTIONS.restored, rule: restored === null ? null : toRuleSummary(restored) };
    }
}

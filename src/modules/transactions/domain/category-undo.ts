import {
    CategoryUndoSnapshot,
    categoryUndoSnapshotSchema,
    RuleAfterSnapshot,
    RuleBeforeSnapshot,
    RuleUndoSnapshot,
    TransactionCategoryState
} from '../validation/category-undo.schema';
import { toCategoryOrigin } from './transaction.mapper';
import { REVERT_CONFLICT_REASONS, RevertConflictReason, Transaction } from './transactions.types';

export type { CategoryUndoSnapshot, RuleBeforeSnapshot, RuleUndoSnapshot, TransactionCategoryState };

export interface RuleSummary {
    readonly id: string;
    readonly matchType: string;
    readonly label: string;
    readonly appliesTo: string;
    readonly categoryId: string;
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface RuleSummarySource {
    readonly id: string;
    readonly matchType: string;
    readonly label: string;
    readonly appliesTo: string;
    readonly categoryId: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
}

export function toRuleSummary(rule: RuleSummarySource): RuleSummary {
    return {
        id: rule.id,
        matchType: rule.matchType,
        label: rule.label,
        appliesTo: rule.appliesTo,
        categoryId: rule.categoryId,
        createdAt: rule.createdAt.toISOString(),
        updatedAt: rule.updatedAt.toISOString()
    };
}

export interface RuleStateView {
    readonly id: string;
    readonly categoryId: string;
    readonly label: string;
    readonly appliesTo: string;
    readonly updatedAt: Date;
}

export interface RuleWriteOutcome {
    readonly rule: RuleStateView;
    readonly previous: RuleStateView | null;
}

export interface RevertCheckInput {
    readonly row: Transaction;
    readonly correctionId: string;
    readonly currentRule: RuleStateView | null;
    readonly activeCategoryIds: ReadonlySet<string>;
    readonly previousRule: RuleStateView | null;
}

function toRuleDirection(value: string): RuleBeforeSnapshot['appliesTo'] {
    if (value === 'out' || value === 'in') {
        return value;
    }
    return 'any';
}

function ruleBeforeOf(rule: RuleStateView): RuleBeforeSnapshot {
    return { categoryId: rule.categoryId, label: rule.label, appliesTo: toRuleDirection(rule.appliesTo) };
}

function ruleAfterOf(rule: RuleStateView): RuleAfterSnapshot {
    return { ...ruleBeforeOf(rule), updatedAt: rule.updatedAt.toISOString() };
}

function ruleUndoOf(outcome: RuleWriteOutcome | null): RuleUndoSnapshot | null {
    if (outcome === null) {
        return null;
    }
    return {
        action: outcome.previous === null ? 'created' : 'updated',
        ruleId: outcome.rule.id,
        before: outcome.previous === null ? null : ruleBeforeOf(outcome.previous),
        after: ruleAfterOf(outcome.rule)
    };
}

function matchesCategoryState(row: Transaction, expected: TransactionCategoryState): boolean {
    return row.categoryId === expected.categoryId && row.categorySource === expected.categorySource && row.ruleId === expected.ruleId;
}

function matchesRuleAfter(rule: RuleStateView, expected: RuleAfterSnapshot): boolean {
    return (
        rule.categoryId === expected.categoryId &&
        rule.label === expected.label &&
        rule.appliesTo === expected.appliesTo &&
        rule.updatedAt.toISOString() === expected.updatedAt
    );
}

function isRestoringOwnPreviousRule(rule: RuleUndoSnapshot | null, before: TransactionCategoryState): boolean {
    if (rule === null) {
        return false;
    }
    return rule.action === 'updated' && rule.ruleId === before.ruleId;
}

function hasStalePreviousRule(undo: CategoryUndoSnapshot, previousRule: RuleStateView | null): boolean {
    if (undo.before.ruleId === null) {
        return false;
    }
    if (isRestoringOwnPreviousRule(undo.rule, undo.before)) {
        return undo.rule?.before?.categoryId !== undo.before.categoryId;
    }
    return previousRule === null || previousRule.categoryId !== undo.before.categoryId;
}

function isRestoredRuleCategoryMissing(undoRule: RuleUndoSnapshot | null, activeCategoryIds: ReadonlySet<string>): boolean {
    if (undoRule === null) {
        return false;
    }
    if (undoRule.action !== 'updated') {
        return false;
    }
    return undoRule.before === null || !activeCategoryIds.has(undoRule.before.categoryId);
}

function findRuleConflict(undoRule: RuleUndoSnapshot | null, currentRule: RuleStateView | null): RevertConflictReason | null {
    if (undoRule === null) {
        return null;
    }
    if (currentRule === null || !matchesRuleAfter(currentRule, undoRule.after)) {
        return REVERT_CONFLICT_REASONS.ruleChanged;
    }
    return null;
}

function findPreviousStateConflict(
    undo: CategoryUndoSnapshot,
    activeCategoryIds: ReadonlySet<string>,
    previousRule: RuleStateView | null
): RevertConflictReason | null {
    if (undo.before.categoryId !== null && !activeCategoryIds.has(undo.before.categoryId)) {
        return REVERT_CONFLICT_REASONS.previousCategoryMissing;
    }
    if (isRestoredRuleCategoryMissing(undo.rule, activeCategoryIds)) {
        return REVERT_CONFLICT_REASONS.previousCategoryMissing;
    }
    if (hasStalePreviousRule(undo, previousRule)) {
        return REVERT_CONFLICT_REASONS.previousRuleChanged;
    }
    return null;
}

export function categoryStateOfRow(row: Transaction): TransactionCategoryState {
    return { categoryId: row.categoryId, categorySource: toCategoryOrigin(row.categorySource), ruleId: row.ruleId };
}

export function buildCategoryUndoSnapshot(
    id: string,
    applyToPast: boolean,
    beforeRow: Transaction,
    after: TransactionCategoryState,
    ruleOutcome: RuleWriteOutcome | null
): CategoryUndoSnapshot {
    return { id, applyToPast, before: categoryStateOfRow(beforeRow), after, rule: ruleUndoOf(ruleOutcome) };
}

export function parseCategoryUndoSnapshot(raw: unknown): CategoryUndoSnapshot | null {
    const parsed: ReturnType<typeof categoryUndoSnapshotSchema.safeParse> = categoryUndoSnapshotSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
}

export function checkRevertConflicts(undo: CategoryUndoSnapshot | null, input: RevertCheckInput): RevertConflictReason | null {
    if (undo === null) {
        return REVERT_CONFLICT_REASONS.correctionSuperseded;
    }
    if (undo.id !== input.correctionId) {
        return REVERT_CONFLICT_REASONS.correctionSuperseded;
    }
    if (!matchesCategoryState(input.row, undo.after)) {
        return REVERT_CONFLICT_REASONS.transactionChanged;
    }
    return findRuleConflict(undo.rule, input.currentRule) ?? findPreviousStateConflict(undo, input.activeCategoryIds, input.previousRule);
}

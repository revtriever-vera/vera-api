import { z } from 'zod';
import { CATEGORY_ORIGINS } from '../domain/transactions.types';

const CATEGORY_ORIGIN_VALUES = [
    CATEGORY_ORIGINS.user,
    CATEGORY_ORIGINS.rule,
    CATEGORY_ORIGINS.dictionary,
    CATEGORY_ORIGINS.provider,
    CATEGORY_ORIGINS.none
] as const;

const RULE_DIRECTION_VALUES = ['out', 'in', 'any'] as const;
const RULE_CHANGE_ACTIONS = ['created', 'updated'] as const;

export const transactionCategoryStateSchema = z.object({
    categoryId: z.string().nullable(),
    categorySource: z.enum(CATEGORY_ORIGIN_VALUES),
    ruleId: z.string().nullable()
});

export const ruleBeforeSnapshotSchema = z.object({
    categoryId: z.string(),
    label: z.string(),
    appliesTo: z.enum(RULE_DIRECTION_VALUES)
});

export const ruleAfterSnapshotSchema = ruleBeforeSnapshotSchema.extend({
    updatedAt: z.string()
});

export const ruleUndoSnapshotSchema = z.object({
    action: z.enum(RULE_CHANGE_ACTIONS),
    ruleId: z.string(),
    before: ruleBeforeSnapshotSchema.nullable(),
    after: ruleAfterSnapshotSchema
});

export const categoryUndoSnapshotSchema = z.object({
    id: z.string().min(1),
    applyToPast: z.boolean(),
    before: transactionCategoryStateSchema,
    after: transactionCategoryStateSchema,
    rule: ruleUndoSnapshotSchema.nullable()
});

export type TransactionCategoryState = z.infer<typeof transactionCategoryStateSchema>;
export type RuleBeforeSnapshot = z.infer<typeof ruleBeforeSnapshotSchema>;
export type RuleAfterSnapshot = z.infer<typeof ruleAfterSnapshotSchema>;
export type RuleUndoSnapshot = z.infer<typeof ruleUndoSnapshotSchema>;
export type CategoryUndoSnapshot = z.infer<typeof categoryUndoSnapshotSchema>;

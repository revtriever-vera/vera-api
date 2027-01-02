import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { INVESTMENT_GROUPS } from '../../portfolio/services/holding-groups.service';
import { UNIFIED_ITEM_KINDS } from '../../unified-portfolio/services/unified-portfolio.service';
import { MAX_CONTRIBUTION_MINOR } from '../domain/contribution.types';
import { BLOCKED_ITEM_REASONS, GROUP_TARGET_TOTAL_BPS } from '../domain/group-targets.types';

const groupSchema = z.enum(INVESTMENT_GROUPS).describe('Investment group');
const targetBpsSchema = z
    .number()
    .int()
    .min(0)
    .max(GROUP_TARGET_TOTAL_BPS)
    .describe('Target share of the group in basis points (10000 = 100%)');
const minorSchema = (description: string): z.ZodNumber => z.number().int().describe(description);
const bpsSchema = (description: string): z.ZodNumber => z.number().int().describe(description);

export const groupTargetItemSchema = z
    .object({
        group: groupSchema,
        targetBps: targetBpsSchema
    })
    .strict();

export const saveGroupTargetsBodySchema = z
    .object({
        targets: z
            .array(groupTargetItemSchema)
            .min(1)
            .max(INVESTMENT_GROUPS.length)
            .refine(
                (items: readonly { readonly group: string }[]): boolean =>
                    new Set(items.map((item: { readonly group: string }): string => item.group)).size === items.length,
                { message: 'Each investment group may appear only once' }
            )
            .describe('Target shares by group in basis points; omitted groups are set to 0 and all five groups must sum to 10000')
    })
    .strict();

export const undoGroupTargetsBodySchema = z
    .object({
        changeId: z.string().uuid().describe('Identifier of the last group split write, returned in undo.changeId')
    })
    .strict();

export const groupTargetsUndoRefSchema = z
    .object({
        changeId: z.string().uuid().describe('Pass this object unchanged to POST /portfolio/group-targets/undo')
    })
    .strict();

export const groupTargetsReadResponseSchema = z.object({
    chosen: z.boolean().describe('True once the user has explicitly saved their group split'),
    targets: z
        .array(groupTargetItemSchema)
        .nullable()
        .describe('Saved group split across all five groups in canonical order, or null before the user chooses one'),
    suggestedTargets: z
        .array(groupTargetItemSchema)
        .nullable()
        .describe(
            'Optional suggestion from edited legacy class targets; never active until the user saves it, and never the factory default'
        ),
    updatedAt: z.string().nullable().describe('ISO 8601 timestamp of the last save, or null when not yet chosen')
});

export const groupTargetsWriteResponseSchema = z.object({
    targets: z.array(groupTargetItemSchema).describe('Saved group split across all five groups in canonical order'),
    updatedAt: z.string().describe('ISO 8601 timestamp of the saved split'),
    undo: groupTargetsUndoRefSchema.describe('Identifiers to undo this write')
});

export const groupTargetsUndoResponseSchema = z.object({
    reverted: z.boolean().describe('True when this request reverted the write'),
    skipped: z.boolean().describe('True when the write had already been superseded by a newer save or was not found'),
    targets: z
        .array(groupTargetItemSchema)
        .nullable()
        .describe('Active group split after the undo, or null when the first save was reverted')
});

const groupTargetMapSchema = z
    .object({
        fixed_income: targetBpsSchema,
        stocks: targetBpsSchema,
        real_estate_funds: targetBpsSchema,
        international: targetBpsSchema,
        crypto: targetBpsSchema
    })
    .strict();

export const groupTargetsInverseSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('empty') }).strict(),
    z.object({ kind: z.literal('targets'), targets: groupTargetMapSchema }).strict()
]);

const positiveContributionSchema = (description: string): z.ZodNumber =>
    z.number().int().min(1).max(MAX_CONTRIBUTION_MINOR).describe(description);
const uniqueGroups = (items: readonly { readonly group: string }[]): boolean =>
    new Set(items.map((item: { readonly group: string }): string => item.group)).size === items.length;
const valueDateSchema = z
    .string()
    .date()
    .refine((day: string): boolean => !day.startsWith('0000'))
    .describe('Contribution date, YYYY-MM-DD');

export const groupContributionRequestSchema = z
    .object({
        amountMinor: positiveContributionSchema(
            'Contribution amount in BRL cents, from 1 to 100,000,000,000. Omit to receive only the priority group'
        ).optional()
    })
    .strict();

export const registerContributionAllocationSchema = z
    .object({
        group: groupSchema,
        amountMinor: positiveContributionSchema('Contribution amount allocated to this group, in BRL cents')
    })
    .strict();

export const registerGroupContributionBodySchema = z
    .object({
        requestId: z.string().uuid().describe('Client-generated UUID identifying this registration request for idempotency'),
        amountMinor: positiveContributionSchema('Total contribution amount in BRL cents, from 1 to 100,000,000,000'),
        totalBeforeMinor: z
            .number()
            .int()
            .nonnegative()
            .max(Number.MAX_SAFE_INTEGER)
            .describe('Unified portfolio total before the contribution, in BRL cents, as returned by POST /portfolio/contributions/groups'),
        allocations: z
            .array(registerContributionAllocationSchema)
            .min(1)
            .max(INVESTMENT_GROUPS.length)
            .refine(uniqueGroups, { message: 'Each investment group may appear only once' })
            .describe('Funded groups and their amounts in BRL cents; must sum to amountMinor and match the current plan'),
        valueDate: valueDateSchema
            .optional()
            .describe('Contribution date, YYYY-MM-DD. Defaults to today in the company time zone; a date after today answers 422')
    })
    .strict();

export const registerGroupContributionResponseSchema = z
    .object({
        changeId: z.string().uuid().describe('Identifier of the balance batch created by this contribution'),
        balanceIds: z.array(z.string().uuid()).min(1).describe('Identifiers of every balance created by this contribution')
    })
    .strict()
    .describe('Pass this object unchanged to POST /investment-balances/undo to revert the contribution');

export const blockedPortfolioItemSchema = z.object({
    kind: z.enum(UNIFIED_ITEM_KINDS).describe('Kind of blocking item: position, fixed_income or balance'),
    id: z.string().uuid().describe('Identifier of the blocking balance, position or fixed income title'),
    group: groupSchema,
    name: z.string().nullable().describe('Display name of the blocking item when known'),
    symbol: z.string().nullable().describe('Ticker symbol when the blocking item is a position'),
    bank: z.string().nullable().describe('Bank or issuer name when known'),
    product: z.string().nullable().describe('Product or fixed income title kind when known'),
    reason: z
        .enum(BLOCKED_ITEM_REASONS)
        .describe('Why the item blocks the contribution calculation: uncertain_balance, missing_quote, missing_rate or missing_index')
});

export const groupContributionStateSchema = z.object({
    group: groupSchema,
    targetBps: bpsSchema('User chosen target share for this group, in basis points'),
    valueBeforeMinor: minorSchema('Current group value in the unified portfolio before the contribution, in BRL cents'),
    valueAfterMinor: minorSchema('Group value after the contribution, in BRL cents'),
    shareBeforeBps: bpsSchema('Group share before the contribution, in basis points'),
    shareAfterBps: bpsSchema('Group share after the contribution, in basis points'),
    amountMinor: minorSchema('Contribution amount allocated to this group, in BRL cents (0 when above target)')
});

export const readyGroupContributionResponseSchema = z.object({
    status: z.literal('ready').describe('Answer computed from the unified portfolio and the user chosen group split'),
    currency: z.literal('BRL').describe('Every monetary amount in the response is expressed in BRL cents'),
    amountMinor: minorSchema('Requested contribution in BRL cents'),
    totalBeforeMinor: minorSchema('Total unified portfolio value before the contribution, in BRL cents'),
    totalAfterMinor: minorSchema('Total unified portfolio value after the contribution, in BRL cents'),
    priorityGroup: groupSchema.describe('Group farthest below its target'),
    groups: z
        .array(groupContributionStateSchema)
        .describe('All five groups in canonical order with amountMinor, target and before/after values and shares')
});

export const groupOnlyContributionResponseSchema = z.object({
    status: z.literal('group_only').describe('No amount was informed: returns only the group farthest below target'),
    priorityGroup: groupSchema.describe('Group farthest below its target')
});

export const missingSplitContributionResponseSchema = z.object({
    status: z.literal('missing_split').describe('The user has not chosen a group split yet'),
    suggestedTargets: z
        .array(groupTargetItemSchema)
        .nullable()
        .describe('Suggestion from edited legacy class targets; never active until the user saves it')
});

export const uncertainBalancesContributionResponseSchema = z.object({
    status: z
        .literal('uncertain_balances')
        .describe('Blocked because at least one counted item is uncertain or lacks a quote, exchange rate or index'),
    blockedItems: z
        .array(blockedPortfolioItemSchema)
        .describe('Items with uncertain balance, missing quote, missing exchange rate or missing index that block the answer')
});

export const groupContributionResponseSchema = z.union([
    readyGroupContributionResponseSchema,
    groupOnlyContributionResponseSchema,
    missingSplitContributionResponseSchema,
    uncertainBalancesContributionResponseSchema
]);

export class SaveGroupTargetsBodyDto extends createZodDto(saveGroupTargetsBodySchema) {}
export class UndoGroupTargetsBodyDto extends createZodDto(undoGroupTargetsBodySchema) {}
export class GroupContributionRequestDto extends createZodDto(groupContributionRequestSchema) {}
export class RegisterGroupContributionBodyDto extends createZodDto(registerGroupContributionBodySchema) {}

export type GroupTargetsReadResponse = z.infer<typeof groupTargetsReadResponseSchema>;
export type GroupTargetsWriteResponse = z.infer<typeof groupTargetsWriteResponseSchema>;
export type GroupTargetsUndoResponse = z.infer<typeof groupTargetsUndoResponseSchema>;
export type GroupContributionResponse = z.infer<typeof groupContributionResponseSchema>;
export type RegisterGroupContributionResponse = z.infer<typeof registerGroupContributionResponseSchema>;

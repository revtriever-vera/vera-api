import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { INVESTMENT_GROUPS } from '../../portfolio/services/holding-groups.service';
import { UNIFIED_ITEM_KINDS } from '../../unified-portfolio/services/unified-portfolio.service';
import { MAX_CONTRIBUTION_MINOR } from '../domain/contribution.types';
import { BLOCKED_ITEM_REASONS, GROUP_CONTRIBUTION_STATUSES, GROUP_TARGET_TOTAL_BPS } from '../domain/group-targets.types';

const groupSchema = z.enum(INVESTMENT_GROUPS).describe('Investment group');
const targetBpsSchema = z
    .number()
    .int()
    .min(0)
    .max(GROUP_TARGET_TOTAL_BPS)
    .describe('Target share of the group in basis points (10000 = 100%)');
const minorSchema = (description: string): z.ZodNumber => z.number().int().describe(description);
const bpsSchema = (description: string): z.ZodNumber => z.number().int().describe(description);
const contributionAmountSchema = z.number().int().min(1).max(MAX_CONTRIBUTION_MINOR);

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

export const groupContributionQuerySchema = z.object({
    amountMinor: z.coerce
        .number()
        .pipe(contributionAmountSchema)
        .optional()
        .describe(
            'Contribution amount in BRL cents, from 1 to 100,000,000,000. Omit to receive only the priority group without split amounts'
        )
});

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
        .describe('Why the item blocks the contribution calculation: uncertain_balance, missing_quote or missing_rate')
});

export const groupAllocationItemSchema = z.object({
    group: groupSchema,
    amountMinor: minorSchema('Contribution amount allocated to this group, in BRL cents'),
    valueBeforeMinor: minorSchema('Current group value in the unified portfolio before the contribution, in BRL cents'),
    valueAfterMinor: minorSchema('Group value after the contribution, in BRL cents'),
    shareBeforeBps: bpsSchema('Group share in the unified portfolio before the contribution, in basis points'),
    shareAfterBps: bpsSchema('Group share in the unified portfolio after the contribution, in basis points'),
    targetBps: bpsSchema('User chosen target share for this group, in basis points')
});

export const groupContributionStateSchema = z.object({
    group: groupSchema,
    targetBps: bpsSchema('User chosen target share for this group, in basis points'),
    valueBeforeMinor: minorSchema('Current group value in the unified portfolio before the contribution, in BRL cents'),
    valueAfterMinor: minorSchema('Group value after the contribution, in BRL cents'),
    shareBeforeBps: bpsSchema('Group share before the contribution, in basis points'),
    shareAfterBps: bpsSchema('Group share after the contribution, in basis points'),
    amountMinor: minorSchema('Contribution amount allocated to this group, in BRL cents (0 when no amount or above target)')
});

export const groupContributionResponseSchema = z.object({
    status: z
        .enum(GROUP_CONTRIBUTION_STATUSES)
        .describe(
            'ready: answer computed; missing_split: user has not chosen a split; uncertain_balances: blocked by uncertain or unpriced items'
        ),
    currency: z.literal('BRL').describe('Every monetary amount in the response is expressed in BRL cents'),
    amountMinor: minorSchema('Requested contribution in BRL cents, or null when omitted').nullable(),
    totalBeforeMinor: minorSchema('Total unified portfolio value before the contribution, in BRL cents, or null without split').nullable(),
    totalAfterMinor: minorSchema(
        'Total unified portfolio value after the contribution, in BRL cents, or null when blocked or without split'
    ).nullable(),
    priorityGroup: groupSchema
        .nullable()
        .describe('Group farthest below its target; returned even when amountMinor is omitted, null when blocked or split is missing'),
    allocations: z
        .array(groupAllocationItemSchema)
        .describe(
            'Groups receiving a positive share of the contribution, ordered by amount descending; empty without amount or when blocked'
        ),
    groups: z
        .array(groupContributionStateSchema)
        .describe('All five groups in canonical order with before and after shares when ready; empty when blocked or split is missing'),
    blockedItems: z
        .array(blockedPortfolioItemSchema)
        .describe('Items with uncertain balance, missing quote or missing exchange rate that block the answer; empty when ready'),
    suggestedTargets: z
        .array(groupTargetItemSchema)
        .nullable()
        .describe('Suggestion from edited legacy class targets when status is missing_split; null otherwise')
});

export class SaveGroupTargetsBodyDto extends createZodDto(saveGroupTargetsBodySchema) {}
export class UndoGroupTargetsBodyDto extends createZodDto(undoGroupTargetsBodySchema) {}
export class GroupContributionQueryDto extends createZodDto(groupContributionQuerySchema) {}

export type GroupTargetsReadResponse = z.infer<typeof groupTargetsReadResponseSchema>;
export type GroupTargetsWriteResponse = z.infer<typeof groupTargetsWriteResponseSchema>;
export type GroupTargetsUndoResponse = z.infer<typeof groupTargetsUndoResponseSchema>;
export type GroupContributionResponse = z.infer<typeof groupContributionResponseSchema>;

import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { INVESTMENT_GROUPS } from '../../portfolio/services/holding-groups.service';
import { MAX_CONTRIBUTION_MINOR } from '../domain/contribution.types';

const groupSchema = z.enum(INVESTMENT_GROUPS).describe('Investment group');
const minorSchema = (description: string): z.ZodNumber => z.number().int().describe(description);
const positiveContributionSchema = (description: string): z.ZodNumber =>
    z.number().int().min(1).max(MAX_CONTRIBUTION_MINOR).describe(description);
const uniqueGroups = (items: readonly { readonly group: string }[]): boolean =>
    new Set(items.map((item: { readonly group: string }): string => item.group)).size === items.length;
const uniqueIds = (ids: readonly string[]): boolean => new Set(ids).size === ids.length;
const valueDateSchema = z
    .string()
    .date()
    .refine((day: string): boolean => !day.startsWith('0000'))
    .describe('Contribution date, YYYY-MM-DD');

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

export const registeredContributionItemSchema = z
    .object({
        group: groupSchema,
        amountMinor: positiveContributionSchema('Contribution amount registered for this group, in BRL cents'),
        balanceId: z.string().uuid().describe('Identifier of the investment balance created for this group')
    })
    .strict();

export const storedContributionAllocationsSchema = z.array(registeredContributionItemSchema).min(1);

export const groupContributionUndoSchema = z
    .object({
        changeId: z.string().uuid().describe('Identifier of the balance batch created by this contribution'),
        balanceIds: z
            .array(z.string().uuid())
            .min(1)
            .refine(uniqueIds, { message: 'balanceIds must not contain duplicates' })
            .describe('Identifiers of every balance created by this contribution')
    })
    .strict()
    .describe('Pass this object unchanged to POST /portfolio/contributions/groups/undo or POST /investment-balances/undo');

export const registerGroupContributionResponseSchema = z.object({
    requestId: z.string().uuid().describe('Client request identifier echoed back'),
    currency: z.literal('BRL').describe('Every monetary amount in the response is expressed in BRL cents'),
    amountMinor: minorSchema('Total contribution amount registered, in BRL cents'),
    valueDate: valueDateSchema,
    totalBeforeMinor: minorSchema('Unified portfolio total before the contribution, in BRL cents'),
    totalAfterMinor: minorSchema('Unified portfolio total after the contribution, in BRL cents'),
    allocations: z
        .array(registeredContributionItemSchema)
        .min(1)
        .describe('Funded groups and the balance ids created in canonical group order'),
    undo: groupContributionUndoSchema
});

export const undoGroupContributionBodySchema = groupContributionUndoSchema;

export const undoGroupContributionResponseSchema = z.object({
    revertedIds: z.array(z.string().uuid()).describe('Contribution balances removed by this request'),
    skippedIds: z
        .array(z.string().uuid())
        .describe('Contribution balances left untouched because the write was superseded or a row changed')
});

export class RegisterGroupContributionBodyDto extends createZodDto(registerGroupContributionBodySchema) {}
export class UndoGroupContributionBodyDto extends createZodDto(undoGroupContributionBodySchema) {}

export type RegisterGroupContributionResponse = z.infer<typeof registerGroupContributionResponseSchema>;
export type UndoGroupContributionResponse = z.infer<typeof undoGroupContributionResponseSchema>;

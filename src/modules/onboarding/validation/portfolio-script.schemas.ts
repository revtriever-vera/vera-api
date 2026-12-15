import { z } from 'zod';
import { confirmedBalancesSchema } from '../../investment-import/services/position-intake.service';
import {
    BROKER_IDS,
    EXCHANGE_IDS,
    INITIAL_PORTFOLIO_STATE,
    MAX_ISSUER_CHARS,
    PORTFOLIO_SOURCE_IDS,
    REVIEW_ORIGINS,
    TARGET_CHOICES
} from '../domain/script/portfolio/portfolio.types';

export const portfolioActionSchemas = [
    z.object({ type: z.literal('CONFIRM_POSITIONS'), positions: confirmedBalancesSchema }),
    z.object({ type: z.literal('PICK_SOURCES'), sources: z.array(z.enum(PORTFOLIO_SOURCE_IDS)) }),
    z.object({ type: z.literal('PICK_BROKER'), broker: z.enum(BROKER_IDS) }),
    z.object({ type: z.literal('PICK_EXCHANGE'), exchange: z.enum(EXCHANGE_IDS) }),
    z.object({ type: z.literal('CONFIRM_IMPORT') }),
    z.object({ type: z.literal('BANK_FIXED'), issuer: z.string() }),
    z.object({ type: z.literal('TARGET'), choice: z.enum(TARGET_CHOICES) })
] as const;

export const portfolioActionFields = {
    positions: confirmedBalancesSchema
        .optional()
        .describe(
            'CONFIRM_POSITIONS only. All reviewed balances, including any corrections, saved together at sources. The API resolves class and ticker again'
        ),
    sources: z
        .array(z.enum(PORTFOLIO_SOURCE_IDS))
        .max(PORTFOLIO_SOURCE_IDS.length)
        .optional()
        .describe('PICK_SOURCES only: where the investments are (`b3`, `ext`, `crypto`, `bank`); empty for "none of these"'),
    broker: z.enum(BROKER_IDS).optional().describe('PICK_BROKER only: the broker abroad, or `other`'),
    exchange: z.enum(EXCHANGE_IDS).optional().describe('PICK_EXCHANGE only: the exchange, `selfcustody` for an own wallet, or `other`'),
    issuer: z
        .string()
        .trim()
        .min(1)
        .max(MAX_ISSUER_CHARS)
        .optional()
        .describe('BANK_FIXED only: issuer of the title just registered with POST /fixed-income/titles, as typed in the form'),
    choice: z.enum(TARGET_CHOICES).optional().describe('TARGET only: define the target allocation `now` or `later`')
};

export const PORTFOLIO_REQUIRED_FIELDS: Readonly<Record<string, readonly string[]>> = {
    CONFIRM_POSITIONS: ['positions'],
    PICK_SOURCES: ['sources'],
    PICK_BROKER: ['broker'],
    PICK_EXCHANGE: ['exchange'],
    BANK_FIXED: ['issuer'],
    TARGET: ['choice']
};

export const portfolioStateSchema = z
    .object({
        broker: z.enum(BROKER_IDS).nullable(),
        exchange: z.enum(EXCHANGE_IDS).nullable(),
        negotiation: z.boolean(),
        movement: z.boolean(),
        review: z
            .object({
                previewId: z.string().uuid(),
                origin: z.nativeEnum(REVIEW_ORIGINS),
                operations: z.number().int(),
                assets: z.number().int(),
                negotiation: z.boolean(),
                movement: z.boolean()
            })
            .nullable(),
        consent: z.object({ sha256: z.string(), step: z.string(), origin: z.enum(['note', 'foreign', 'cryptoPrint']) }).nullable(),
        evolutionPreviewed: z.boolean().default(false),
        targetNow: z.boolean().default(false)
    })
    .default(INITIAL_PORTFOLIO_STATE);

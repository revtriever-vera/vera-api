import { z } from 'zod';

export const MAX_BALANCES: number = 50;
const name = z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u);
const cents = z
    .number()
    .int()
    .positive()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / MAX_BALANCES));
const currency = z.enum(['BRL', 'USD']);

export const confirmedBalanceSchema = z.object({
    status: z.literal('ready').describe('Only send a reviewed row, after correcting any ambiguity'),
    product: name.describe('Product, class or ticker as reviewed by the person'),
    institution: name.nullable().describe('Bank or broker if stated, otherwise null'),
    amountCents: cents.describe('Current balance in integer cents, never the unit price or cost'),
    currency: currency.describe('Currency of the balance')
});

export const confirmedBalancesSchema = z.array(confirmedBalanceSchema).min(1).max(MAX_BALANCES);
export const extractedBalanceSchema = confirmedBalanceSchema.extend({
    status: z
        .enum(['ready', 'ambiguous', 'unrecognized'])
        .describe('Only ready rows may be confirmed. Ask for clarification or correction otherwise'),
    product: name.nullable().describe('Product, class or ticker, null when unreadable'),
    amountCents: cents.nullable().describe('Current balance in integer cents, null when unclear'),
    currency: currency.nullable().describe('Currency of the balance, null when unclear')
});
export const balanceAnswerSchema = z.object({ positions: z.array(extractedBalanceSchema).max(MAX_BALANCES) });
export const balanceClassKeySchema = z.enum(['rf_ipca', 'rf_pre', 'rf_pos', 'acoes_br', 'fii', 'cripto', 'acoes_eua', 'reits']);
export const positionPreviewSchema = z.object({
    positions: z
        .array(
            extractedBalanceSchema.extend({
                classKey: balanceClassKeySchema
                    .nullable()
                    .describe('Asset class resolved by the API. Null for pending index or unresolved rows')
            })
        )
        .min(1)
        .max(MAX_BALANCES)
        .describe('Editable balances in source order, including unresolved rows. Nothing has been saved')
});
export type ConfirmedBalance = z.infer<typeof confirmedBalanceSchema>;
export type ExtractedBalance = z.infer<typeof extractedBalanceSchema>;
export type PositionPreview = z.infer<typeof positionPreviewSchema>;

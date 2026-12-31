import { z } from 'zod';

const optionalText = z.string().nullish();

export const malvoAuthResponseSchema = z.object({
    apiKey: z.string().min(1)
});

export const malvoItemResponseSchema = z.object({
    id: z.string().min(1),
    clientUserId: optionalText,
    status: z.string().min(1),
    executionStatus: optionalText,
    connector: z.object({ name: optionalText, imageUrl: optionalText, oauthUrl: optionalText }).nullish(),
    lastUpdatedAt: optionalText,
    consentExpiresAt: optionalText
});

export type MalvoItemResponse = z.infer<typeof malvoItemResponseSchema>;

const malvoConnectorCredentialSchema = z.object({
    name: optionalText
});

export const malvoConnectorSchema = z.object({
    id: z.number().int().nonnegative(),
    name: z.string().min(1),
    imageUrl: optionalText,
    country: optionalText,
    type: optionalText,
    credentials: z.array(malvoConnectorCredentialSchema).nullish(),
    isSandbox: z.boolean().nullish(),
    health: z.object({ status: optionalText }).nullish()
});

export const malvoConnectorsPageSchema = z.object({
    results: z.array(malvoConnectorSchema),
    page: z.number().int().positive().nullish(),
    totalPages: z.number().int().nonnegative().nullish()
});

export type MalvoConnectorResponse = z.infer<typeof malvoConnectorSchema>;

const partySchema = z.object({
    name: optionalText,
    documentNumber: z.object({ value: optionalText }).nullish()
});

export const malvoAccountSchema = z.object({
    id: z.string().min(1),
    type: z.string().min(1),
    subtype: optionalText,
    name: z.string().min(1),
    marketingName: optionalText,
    number: optionalText,
    currencyCode: z.string().min(1)
});

export const malvoAccountsPageSchema = z.object({
    results: z.array(malvoAccountSchema),
    page: z.number().int().positive().nullish(),
    totalPages: z.number().int().nonnegative().nullish()
});

export const malvoTransactionSchema = z.object({
    id: z.string().min(1),
    accountId: z.string().min(1).nullish(),
    date: z.string().min(1),
    description: z.string(),
    descriptionRaw: optionalText,
    amount: z.number(),
    currencyCode: optionalText,
    amountInAccountCurrency: z.number().nullish(),
    status: optionalText,
    categoryId: optionalText,
    paymentData: z.object({ payer: partySchema.nullish(), receiver: partySchema.nullish() }).nullish(),
    merchant: z.object({ name: optionalText, businessName: optionalText, cnpj: optionalText }).nullish(),
    creditCardMetadata: z.object({ installmentNumber: z.number().int().nullish(), totalInstallments: z.number().int().nullish() }).nullish()
});

export const malvoTransactionsV2PageSchema = z.object({
    items: z.array(malvoTransactionSchema).optional(),
    results: z.array(malvoTransactionSchema).optional(),
    next: optionalText
});

export type MalvoAccountResponse = z.infer<typeof malvoAccountSchema>;
export type MalvoTransactionResponse = z.infer<typeof malvoTransactionSchema>;

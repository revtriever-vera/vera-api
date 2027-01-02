import { z } from 'zod';
import { CATEGORY_ORIGINS, TRANSACTION_SOURCES } from '../domain/transactions.types';

const SOURCE_VALUES = [
    TRANSACTION_SOURCES.pluggy,
    TRANSACTION_SOURCES.bankConnection,
    TRANSACTION_SOURCES.ofx,
    TRANSACTION_SOURCES.csv,
    TRANSACTION_SOURCES.model,
    TRANSACTION_SOURCES.sample,
    TRANSACTION_SOURCES.manual
] as const;

const CATEGORY_ORIGIN_VALUES = [
    CATEGORY_ORIGINS.user,
    CATEGORY_ORIGINS.rule,
    CATEGORY_ORIGINS.dictionary,
    CATEGORY_ORIGINS.provider,
    CATEGORY_ORIGINS.none
] as const;

export const transactionSnapshotSchema = z.object({
    source: z.enum(SOURCE_VALUES),
    externalId: z.string(),
    date: z.string(),
    amountMinor: z.number().int(),
    description: z.string(),
    normalizedDescription: z.string(),
    counterpartyName: z.string().nullable(),
    counterpartyKey: z.string().nullable(),
    providerCategoryId: z.string().nullable(),
    installmentNumber: z.number().int().nullable(),
    installmentTotal: z.number().int().nullable(),
    categoryId: z.string().nullable(),
    categorySource: z.enum(CATEGORY_ORIGIN_VALUES),
    ruleId: z.string().nullable()
});

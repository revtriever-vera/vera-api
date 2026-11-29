import { z } from 'zod';
import { CLASS_KEYS } from '../domain/catalog.types';
import { SECTORS } from '../domain/sectors.types';

export const curatedEntrySchema = z
    .object({
        symbol: z.string().regex(/^[A-Z0-9.-]{1,12}$/),
        classKey: z.nativeEnum(CLASS_KEYS).nullable(),
        dollarExposure: z.boolean()
    })
    .strict();

export const curatedMapSchema = z.array(curatedEntrySchema);

export const curatedEtfEntrySchema = curatedEntrySchema.extend({ cnpj: z.string().regex(/^\d{14}$/) }).strict();

export const curatedEtfMapSchema = z.array(curatedEtfEntrySchema);

export type CuratedEntry = z.infer<typeof curatedEntrySchema>;

export type CuratedEtfEntry = z.infer<typeof curatedEtfEntrySchema>;

export const popularAssetsSchema = z.record(
    z.string(),
    z.array(z.object({ market: z.enum(['B3', 'US', 'CRYPTO', 'TESOURO', 'CVM']), externalId: z.string().min(1) }).strict())
);

export type PopularAssets = z.infer<typeof popularAssetsSchema>;

export const seedAssetSchema = z
    .object({
        market: z.enum(['B3', 'US', 'CRYPTO', 'TESOURO', 'CVM']),
        externalId: z.string().min(1),
        symbol: z.string().min(1),
        name: z.string().min(1),
        kind: z.enum(['stock', 'etf', 'fii', 'bdr', 'reit', 'crypto', 'treasury', 'fund']),
        currency: z.enum(['BRL', 'USD']),
        maturityDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
        rank: z.number().int().positive().optional(),
        fundClassification: z.string().min(1).optional(),
        fundAnbima: z.string().min(1).optional()
    })
    .strict();

export const seedAssetsSchema = z.array(seedAssetSchema);

export type SeedAsset = z.infer<typeof seedAssetSchema>;

export const assetProfileSchema = z
    .object({
        market: z.enum(['B3', 'US', 'CRYPTO']),
        symbol: z.string().regex(/^[A-Z0-9.-]{1,12}$/),
        sector: z.nativeEnum(SECTORS),
        issuerGroupId: z
            .string()
            .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
            .nullable()
    })
    .strict();

export const assetProfilesSchema = z.array(assetProfileSchema);

export type AssetProfileEntry = z.infer<typeof assetProfileSchema>;

export const usCuratedAssetsSchema = z.array(
    seedAssetSchema
        .extend({ market: z.literal('US'), symbol: z.string().regex(/^[A-Z0-9.-]{1,12}$/), kind: z.enum(['stock', 'etf']) })
        .strict()
);

export const cryptoCuratedAssetsSchema = z.array(
    seedAssetSchema
        .extend({
            market: z.literal('CRYPTO'),
            externalId: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
            symbol: z.string().regex(/^[A-Z0-9]{1,12}$/),
            kind: z.literal('crypto'),
            rank: z.number().int().positive()
        })
        .strict()
);

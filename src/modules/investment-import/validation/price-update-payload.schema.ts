import { z } from 'zod';

export const MAX_PRICE_UPDATES: number = 200;

export const priceUpdatePayloadSchema = z.object({
    previewId: z.string().uuid(),
    prices: z
        .array(
            z.object({
                assetId: z.string().uuid(),
                price: z.string().regex(/^\d{1,16}(\.\d{1,10})?$/),
                currency: z.enum(['BRL', 'USD']),
                priceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
            })
        )
        .min(1)
        .max(MAX_PRICE_UPDATES)
});

export type PriceUpdatePayload = z.infer<typeof priceUpdatePayloadSchema>;
export type PriceUpdateItem = PriceUpdatePayload['prices'][number];

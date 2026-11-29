export const PRICE_KINDS = { us: 'us', crypto: 'crypto' } as const;
export type PriceKind = (typeof PRICE_KINDS)[keyof typeof PRICE_KINDS];

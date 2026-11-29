import { DecimalUtil } from '../../../../shared/utils/decimal.util';
import { PriceReading, ReadPrice } from './price-reading';

export interface PricedAsset {
    readonly id: string;
    readonly symbol: string;
}

export interface MatchedPrice {
    readonly assetId: string;
    readonly symbol: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
}

export interface PriceMatch {
    readonly updates: readonly MatchedPrice[];
    readonly fresh: readonly MatchedPrice[];
}

export interface MatchFacts {
    readonly assets: ReadonlyMap<string, PricedAsset>;
    readonly held: ReadonlyMap<string, string>;
    readonly fresh: ReadonlySet<string>;
}

function sameQuantity(read: string, held: string | undefined): boolean {
    return held !== undefined && DecimalUtil.of(read).eq(DecimalUtil.of(held));
}

function matchedOf(price: ReadPrice, priceDate: string, facts: MatchFacts): MatchedPrice | null {
    const asset: PricedAsset | undefined = facts.assets.get(price.symbol);
    if (asset === undefined || !sameQuantity(price.quantity, facts.held.get(asset.id))) {
        return null;
    }
    return { assetId: asset.id, symbol: asset.symbol, price: price.price, currency: price.currency, priceDate };
}

/**
 * Every price read must be of an asset the account holds with the very quantity printed; one that is not sends the whole
 * reading back to the import path. An asset with a fresh provider quote is set aside: the provider wins.
 */
export function matchPrices(reading: PriceReading, facts: MatchFacts): PriceMatch | null {
    const matched: (MatchedPrice | null)[] = reading.prices.map((price: ReadPrice): MatchedPrice | null =>
        matchedOf(price, reading.priceDate, facts)
    );
    if (!matched.every((item: MatchedPrice | null): item is MatchedPrice => item !== null)) {
        return null;
    }
    const updates: MatchedPrice[] = matched.filter((item: MatchedPrice): boolean => !facts.fresh.has(item.assetId));
    const fresh: MatchedPrice[] = matched.filter((item: MatchedPrice): boolean => facts.fresh.has(item.assetId));
    return updates.length === 0 ? null : { updates, fresh };
}

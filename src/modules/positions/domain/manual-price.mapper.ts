import { isManualPriceStale } from './manual-price-staleness';
import { ManualPrice, ManualPriceConversion, ManualPriceView } from './manual-prices.types';

function conversionOf(price: ManualPrice): ManualPriceConversion | null {
    if (price.enteredPrice === null || price.enteredCurrency === null || price.exchangeRate === null || price.exchangeRateDate === null) {
        return null;
    }
    return {
        fromPrice: price.enteredPrice,
        fromCurrency: price.enteredCurrency,
        rate: price.exchangeRate,
        rateDate: price.exchangeRateDate
    };
}

export function toManualPriceView(price: ManualPrice, market: string, today: string): ManualPriceView {
    return {
        assetId: price.assetId,
        price: price.price,
        currency: price.currency,
        priceDate: price.priceDate,
        stale: isManualPriceStale(price.priceDate, market, today),
        conversion: conversionOf(price),
        updatedAt: price.updatedAt.toISOString()
    };
}

import { CLOSE_OUTCOMES, CloseOutcome } from '../domain/market-data.types';
import { DatedPrice, ResolvedClose, resolveClose } from '../domain/period-closes';
import { CloseResult, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';

export function resultsOf(asset: ProviderAsset, points: readonly DatedPrice[], request: HistoryRequest, source: string): CloseResult[] {
    return request.dates.map((date: string): CloseResult => {
        const resolved: ResolvedClose = resolveClose(points, date, request.period, request.now);
        if (resolved.point === null) {
            return { assetId: asset.assetId, date, outcome: resolved.outcome, close: null };
        }
        return {
            assetId: asset.assetId,
            date,
            outcome: CLOSE_OUTCOMES.found,
            close: {
                assetId: asset.assetId,
                date,
                price: resolved.point.price,
                adjustedPrice: resolved.point.adjustedPrice,
                currency: asset.currency,
                priceDate: resolved.point.date,
                source
            }
        };
    });
}

export function uniformResults(assets: readonly ProviderAsset[], dates: readonly string[], outcome: CloseOutcome): CloseResult[] {
    return assets.flatMap((asset: ProviderAsset): CloseResult[] =>
        dates.map((date: string): CloseResult => ({ assetId: asset.assetId, date, outcome, close: null }))
    );
}

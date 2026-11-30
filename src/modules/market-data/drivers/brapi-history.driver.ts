import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { DateUtil } from '../../../shared/utils/date.util';
import { decimalStringOf } from '../../../shared/utils/decimal.util';
import { marketDataConfig } from '../config/market-data.config';
import { ProviderError } from '../domain/market-data.errors';
import { CLOSE_OUTCOMES, QUOTE_GROUPS, QUOTE_PROVIDER_IDS, QuoteGroup } from '../domain/market-data.types';
import { DatedPrice } from '../domain/period-closes';
import { CloseResult, HistoricalPriceSourcePort, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { MarketDataLogService } from '../services/market-data-log.service';
import { ProviderBudgetService } from '../services/provider-budget.service';
import { ProviderCallLockService } from '../services/provider-call-lock.service';
import { BrapiHistoryResponse, brapiHistoryResponseSchema } from '../validation/market-data.schemas';
import { resultsOf, uniformResults } from './history-results';
import { requestJsonReadingError } from './provider-http';

const MS_PER_SECOND: number = 1000;
const HISTORY_RANGE: string = '3mo';
const HISTORY_INTERVAL: string = '1d';

type HistoryPoint = NonNullable<BrapiHistoryResponse['results'][number]['historicalDataPrice']>[number];

function pricedOf(point: HistoryPoint): DatedPrice[] {
    if (point.close === null || point.close === undefined) {
        return [];
    }
    const adjusted: number | null | undefined = point.adjustedClose;
    return [
        {
            date: DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE, new Date(point.date * MS_PER_SECOND)),
            price: decimalStringOf(point.close),
            adjustedPrice: adjusted === null || adjusted === undefined ? null : decimalStringOf(adjusted)
        }
    ];
}

@Injectable()
export class BrapiHistoryDriver extends HistoricalPriceSourcePort {
    public readonly group: QuoteGroup = QUOTE_GROUPS.brapi;

    public constructor(
        @Inject(marketDataConfig.KEY) private readonly config: ConfigType<typeof marketDataConfig>,
        private readonly budget: ProviderBudgetService,
        private readonly lock: ProviderCallLockService,
        private readonly logs: MarketDataLogService
    ) {
        super();
    }

    public available(): boolean {
        return this.config.BRAPI_TOKEN !== undefined;
    }

    public async results(request: HistoryRequest): Promise<CloseResult[]> {
        const token: string | undefined = this.config.BRAPI_TOKEN;
        if (token === undefined || request.dates.length === 0) {
            return uniformResults(request.assets, request.dates, CLOSE_OUTCOMES.deferred);
        }
        const results: CloseResult[] = [];
        for (const [index, asset] of request.assets.entries()) {
            if (!(await this.budget.reserveWithin(QUOTE_PROVIDER_IDS.brapi, 1, request.budgetShare, request.now))) {
                results.push(...uniformResults(request.assets.slice(index), request.dates, CLOSE_OUTCOMES.deferred));
                break;
            }
            results.push(...(await this.resultsOf(asset, request, token)));
        }
        return results;
    }

    private async resultsOf(asset: ProviderAsset, request: HistoryRequest, token: string): Promise<CloseResult[]> {
        try {
            const points: DatedPrice[] = await this.lock.serialized(QUOTE_PROVIDER_IDS.brapi, async () => this.dailyPrices(asset, token));
            return resultsOf(asset, points, request, QUOTE_PROVIDER_IDS.brapi);
        } catch (error: unknown) {
            this.logs.historyFailed(QUOTE_GROUPS.brapi, error);
            if (error instanceof ProviderError && !error.isTransient()) {
                return resultsOf(asset, [], request, QUOTE_PROVIDER_IDS.brapi);
            }
            return uniformResults([asset], request.dates, CLOSE_OUTCOMES.transient);
        }
    }

    private async dailyPrices(asset: ProviderAsset, token: string): Promise<DatedPrice[]> {
        const body: unknown = await requestJsonReadingError(
            `${this.config.BRAPI_BASE_URL}/quote/${encodeURIComponent(asset.externalId)}?range=${HISTORY_RANGE}&interval=${HISTORY_INTERVAL}`,
            { Authorization: `Bearer ${token}` },
            this.config.MARKET_DATA_HTTP_TIMEOUT_MS
        );
        const parsed: z.SafeParseReturnType<unknown, BrapiHistoryResponse> = brapiHistoryResponseSchema.safeParse(body);
        if (!parsed.success) {
            throw ProviderError.formatInvalid();
        }
        const symbol: string = asset.externalId.toUpperCase();
        const points: HistoryPoint[] =
            parsed.data.results.find((result): boolean => result.symbol.toUpperCase() === symbol)?.historicalDataPrice ?? [];
        return points.flatMap(pricedOf);
    }
}

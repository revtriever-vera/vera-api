import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { DateUtil } from '../../../shared/utils/date.util';
import { decimalStringOf } from '../../../shared/utils/decimal.util';
import { marketDataConfig } from '../config/market-data.config';
import { ProviderError } from '../domain/market-data.errors';
import { QUOTE_GROUPS, QUOTE_PROVIDER_IDS, QuoteGroup } from '../domain/market-data.types';
import { HistoricalClose, HistoricalPriceSourcePort } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { MarketDataLogService } from '../services/market-data-log.service';
import { ProviderBudgetService } from '../services/provider-budget.service';
import { BrapiHistoryResponse, brapiHistoryResponseSchema } from '../validation/market-data.schemas';
import { requestJson } from './provider-http';

const MS_PER_SECOND: number = 1000;
const MONTH_LENGTH: number = 7;
const MONTHLY_RANGE: string = '3mo';

type HistoryPoint = NonNullable<BrapiHistoryResponse['results'][number]['historicalDataPrice']>[number];

@Injectable()
export class BrapiHistoryDriver extends HistoricalPriceSourcePort {
    public readonly group: QuoteGroup = QUOTE_GROUPS.brapi;

    public constructor(
        @Inject(marketDataConfig.KEY) private readonly config: ConfigType<typeof marketDataConfig>,
        private readonly budget: ProviderBudgetService,
        private readonly logs: MarketDataLogService
    ) {
        super();
    }

    public async closes(assets: readonly ProviderAsset[], dates: readonly string[], now: Date): Promise<HistoricalClose[]> {
        const token: string | undefined = this.config.BRAPI_TOKEN;
        if (token === undefined || dates.length === 0) {
            return [];
        }
        const closes: HistoricalClose[] = [];
        for (const asset of assets) {
            if (!(await this.budget.reserve(QUOTE_PROVIDER_IDS.brapi, 1, now))) {
                break;
            }
            closes.push(...(await this.closesOf(asset, dates, token)));
        }
        return closes;
    }

    private async closesOf(asset: ProviderAsset, dates: readonly string[], token: string): Promise<HistoricalClose[]> {
        try {
            const monthly: ReadonlyMap<string, string> = await this.monthlyCloses(asset, token);
            return dates.flatMap((date: string): HistoricalClose[] => closeOn(asset, monthly, date));
        } catch (error: unknown) {
            this.logs.historyFailed(QUOTE_GROUPS.brapi, error);
            return [];
        }
    }

    private async monthlyCloses(asset: ProviderAsset, token: string): Promise<ReadonlyMap<string, string>> {
        const body: unknown = await requestJson(
            `${this.config.BRAPI_BASE_URL}/quote/${encodeURIComponent(asset.externalId)}?range=${MONTHLY_RANGE}&interval=1mo`,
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
        return new Map<string, string>(points.flatMap((point: HistoryPoint): [string, string][] => entryOf(point)));
    }
}

function closeOn(asset: ProviderAsset, monthly: ReadonlyMap<string, string>, date: string): HistoricalClose[] {
    const price: string | undefined = monthly.get(date.slice(0, MONTH_LENGTH));
    if (price === undefined) {
        return [];
    }
    return [{ assetId: asset.assetId, date, price, currency: asset.currency, priceDate: date, source: QUOTE_PROVIDER_IDS.brapi }];
}

function entryOf(point: HistoryPoint): [string, string][] {
    if (point.close === null || point.close === undefined) {
        return [];
    }
    const month: string = DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE, new Date(point.date * MS_PER_SECOND)).slice(0, MONTH_LENGTH);
    return [[month, decimalStringOf(point.close)]];
}

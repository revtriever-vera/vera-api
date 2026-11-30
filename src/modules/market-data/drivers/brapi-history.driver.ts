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
import { requestJsonReadingError } from './provider-http';

const MS_PER_SECOND: number = 1000;
const MONTH_LENGTH: number = 7;
const HISTORY_RANGE: string = '3mo';
const HISTORY_INTERVAL: string = '1d';

interface MonthClose {
    readonly price: string;
    readonly priceDate: string;
}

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
            const monthly: ReadonlyMap<string, MonthClose> = await this.monthlyCloses(asset, token);
            return dates.flatMap((date: string): HistoricalClose[] => closeOn(asset, monthly, date));
        } catch (error: unknown) {
            this.logs.historyFailed(QUOTE_GROUPS.brapi, error);
            return [];
        }
    }

    private async monthlyCloses(asset: ProviderAsset, token: string): Promise<ReadonlyMap<string, MonthClose>> {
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
        const ordered: HistoryPoint[] = [...points].sort((left: HistoryPoint, right: HistoryPoint): number => left.date - right.date);
        return new Map<string, MonthClose>(ordered.flatMap((point: HistoryPoint): [string, MonthClose][] => entryOf(point)));
    }
}

function closeOn(asset: ProviderAsset, monthly: ReadonlyMap<string, MonthClose>, date: string): HistoricalClose[] {
    const close: MonthClose | undefined = monthly.get(date.slice(0, MONTH_LENGTH));
    if (close === undefined || close.priceDate > date) {
        return [];
    }
    return [
        {
            assetId: asset.assetId,
            date,
            price: close.price,
            currency: asset.currency,
            priceDate: close.priceDate,
            source: QUOTE_PROVIDER_IDS.brapi
        }
    ];
}

function entryOf(point: HistoryPoint): [string, MonthClose][] {
    if (point.close === null || point.close === undefined) {
        return [];
    }
    const priceDate: string = DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE, new Date(point.date * MS_PER_SECOND));
    return [[priceDate.slice(0, MONTH_LENGTH), { price: decimalStringOf(point.close), priceDate }]];
}

import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { DateUtil } from '../../../shared/utils/date.util';
import { divDecimal } from '../../../shared/utils/decimal.util';
import { marketDataConfig } from '../config/market-data.config';
import { ProviderError } from '../domain/market-data.errors';
import { FAILURE_REASONS, FAILURE_STAGES, QUOTE_PROVIDER_IDS, QuoteProviderId, StoredRate } from '../domain/market-data.types';
import { ProviderAsset, ProviderBatchResult, ProviderFailure, ProviderQuote, QuoteProviderPort } from '../ports/quote-provider.port';
import { ExchangeRateReaderService } from '../services/exchange-rate-reader.service';
import { ProviderBudgetService } from '../services/provider-budget.service';
import { MercadoBitcoinTickers, mercadoBitcoinTickersSchema } from '../validation/market-data.schemas';
import { budgetFailures, chunksOf, failureOf, failuresFor, mergeResults } from './provider-batch';
import { requestJson } from './provider-http';

type Ticker = MercadoBitcoinTickers[number];

const MAX_BATCH: number = 50;
const QUOTE_SIDE: string = 'BRL';
const PRICE_SCALE: number = 8;
const UTC_TIMEZONE: string = 'UTC';
const SYMBOL_PATTERN: RegExp = /^[A-Z0-9]+$/;
const REQUEST_HEADERS: Readonly<Record<string, string>> = {
    'User-Agent': 'Vera/1.0 (+https://github.com/revtriever-vera/vera-api)',
    Accept: 'application/json'
};

@Injectable()
export class MercadoBitcoinQuoteDriver extends QuoteProviderPort {
    public readonly provider: QuoteProviderId = QUOTE_PROVIDER_IDS.mercadobitcoin;
    public readonly maxBatchSize: number = MAX_BATCH;

    public constructor(
        @Inject(marketDataConfig.KEY) private readonly config: ConfigType<typeof marketDataConfig>,
        private readonly budget: ProviderBudgetService,
        private readonly rates: ExchangeRateReaderService
    ) {
        super();
    }

    public async fetchBatch(assets: readonly ProviderAsset[]): Promise<ProviderBatchResult> {
        const brlPerUnit: ReadonlyMap<string, string> = await this.ratesFor(assets);
        const results: ProviderBatchResult[] = [];
        for (const chunk of chunksOf(assets, MAX_BATCH)) {
            results.push(await this.fetchChunk(chunk, brlPerUnit));
        }
        return mergeResults(results);
    }

    private async fetchChunk(assets: readonly ProviderAsset[], brlPerUnit: ReadonlyMap<string, string>): Promise<ProviderBatchResult> {
        const failures: ProviderFailure[] = [];
        const listed: ProviderAsset[] = [];
        for (const asset of assets) {
            const refusal: ProviderFailure | null = this.refusalOf(asset, brlPerUnit);
            if (refusal !== null) {
                failures.push(refusal);
                continue;
            }
            listed.push(asset);
        }
        return mergeResults([{ quotes: [], failures }, await this.quoteListed(listed, brlPerUnit)]);
    }

    private async quoteListed(assets: readonly ProviderAsset[], brlPerUnit: ReadonlyMap<string, string>): Promise<ProviderBatchResult> {
        if (assets.length === 0) {
            return { quotes: [], failures: [] };
        }
        if (!(await this.budget.reserve(this.provider, 1))) {
            return { quotes: [], failures: budgetFailures(assets) };
        }
        try {
            return this.readTickers(assets, await this.call(assets), brlPerUnit);
        } catch (error: unknown) {
            return { quotes: [], failures: failuresFor(assets, error) };
        }
    }

    private refusalOf(asset: ProviderAsset, brlPerUnit: ReadonlyMap<string, string>): ProviderFailure | null {
        if (!SYMBOL_PATTERN.test(asset.symbol)) {
            return failureOf(asset, FAILURE_STAGES.notFound, FAILURE_REASONS.symbolUnknown);
        }
        if (!brlPerUnit.has(asset.currency)) {
            return failureOf(asset, FAILURE_STAGES.request, FAILURE_REASONS.exchangeRateUnavailable);
        }
        return null;
    }

    private async call(assets: readonly ProviderAsset[]): Promise<MercadoBitcoinTickers> {
        const symbols: string = assets.map((asset: ProviderAsset): string => pairOf(asset)).join(',');
        const url: string = `${this.config.MERCADOBITCOIN_BASE_URL}/tickers?symbols=${symbols}`;
        const body: unknown = await requestJson(url, REQUEST_HEADERS, this.config.MARKET_DATA_HTTP_TIMEOUT_MS);
        const parsed: z.SafeParseReturnType<unknown, MercadoBitcoinTickers> = mercadoBitcoinTickersSchema.safeParse(body);
        if (!parsed.success) {
            throw ProviderError.formatInvalid();
        }
        return parsed.data;
    }

    private readTickers(
        assets: readonly ProviderAsset[],
        tickers: MercadoBitcoinTickers,
        brlPerUnit: ReadonlyMap<string, string>
    ): ProviderBatchResult {
        const byPair: ReadonlyMap<string, Ticker> = new Map<string, Ticker>(
            tickers.map((ticker: Ticker): [string, Ticker] => [ticker.pair.toUpperCase(), ticker])
        );
        const quotes: ProviderQuote[] = [];
        const failures: ProviderFailure[] = [];
        for (const asset of assets) {
            const ticker: Ticker | undefined = byPair.get(pairOf(asset));
            if (ticker === undefined) {
                failures.push(failureOf(asset, FAILURE_STAGES.notFound, FAILURE_REASONS.symbolUnknown));
                continue;
            }
            quotes.push(this.quoteOf(asset, ticker, brlPerUnit.get(asset.currency) ?? '1'));
        }
        return { quotes, failures };
    }

    private quoteOf(asset: ProviderAsset, ticker: Ticker, brlPerUnit: string): ProviderQuote {
        return {
            assetId: asset.assetId,
            price: divDecimal(ticker.last, brlPerUnit, PRICE_SCALE),
            currency: asset.currency,
            priceDate: DateUtil.localDateIn(UTC_TIMEZONE, new Date(ticker.date * 1000)),
            source: this.provider,
            logoUrl: null
        };
    }

    private async ratesFor(assets: readonly ProviderAsset[]): Promise<ReadonlyMap<string, string>> {
        const now: Date = new Date();
        const currencies: string[] = [...new Set<string>(assets.map((asset: ProviderAsset): string => asset.currency))];
        const rates: (StoredRate | null)[] = await Promise.all(
            currencies.map((currency: string): Promise<StoredRate | null> => this.rates.latest(currency, now))
        );
        return new Map<string, string>(
            rates
                .filter((rate: StoredRate | null): rate is StoredRate => rate !== null)
                .map((rate: StoredRate): [string, string] => [rate.currency, rate.brlPerUnit])
        );
    }
}

function pairOf(asset: ProviderAsset): string {
    return `${asset.symbol}-${QUOTE_SIDE}`;
}

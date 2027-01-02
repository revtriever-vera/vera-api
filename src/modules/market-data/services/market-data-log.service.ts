import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { ProviderError } from '../domain/market-data.errors';
import { QuoteGroup } from '../domain/market-data.types';

const SWEEP: string = 'market-data-sweep';
const CHUNK: string = 'market-data-chunk';
const PROVIDER: string = 'market-data-provider';
const FX: string = 'market-data-fx';
const BUDGET: string = 'market-data-budget';
const INDEX: string = 'market-data-index';
const FUND_HISTORY: string = 'market-data-fund-history';
const PRICE_HISTORY: string = 'market-data-price-history';
const PERIOD_CLOSES: string = 'market-data-period-closes';
const QUOTE_REFRESH: string = 'market-data-quote-refresh';

@Injectable()
export class MarketDataLogService {
    public constructor(private readonly logService: LogService) {}

    public sweepFinished(held: number, chunks: number): void {
        this.logService.info({ message: 'sweep finished', identifier: SWEEP, meta: { held, chunks } });
    }

    public groupWithoutProvider(group: QuoteGroup): void {
        this.logService.warn({ message: 'group without provider', identifier: SWEEP, meta: { group } });
    }

    public logosFailed(provider: string, logos: number, error: unknown): void {
        this.logService.warn({ message: 'asset logos not recorded', identifier: CHUNK, meta: { provider, logos }, error });
    }

    public chunkFinished(provider: string, requested: number, stored: number, failed: number): void {
        this.logService.info({ message: 'chunk finished', identifier: CHUNK, meta: { provider, requested, stored, failed } });
    }

    public providerFailed(provider: string, stage: string, reason: string): void {
        this.logService.warn({ message: 'provider failed', identifier: PROVIDER, meta: { provider, stage, reason } });
    }

    public rateStored(currency: string, date: string, source: string): void {
        this.logService.info({ message: 'exchange rate stored', identifier: FX, meta: { currency, date, source } });
    }

    public rateMissing(currency: string): void {
        this.logService.warn({ message: 'exchange rate missing', identifier: FX, meta: { currency } });
    }

    public rateFailed(currency: string, error: unknown): void {
        this.logService.error({ message: 'exchange rate failed', identifier: FX, meta: { currency }, error });
    }

    public budgetRefused(provider: string, calls: number): void {
        this.logService.warn({ message: 'budget refused', identifier: BUDGET, meta: { provider, calls } });
    }

    public invalidPayload(type: string): void {
        this.logService.error({ message: 'invalid payload', identifier: SWEEP, meta: { type } });
    }

    public indexStored(symbol: string, range: string, stored: number): void {
        this.logService.info({ message: 'market index stored', identifier: INDEX, meta: { symbol, range, stored } });
    }

    public indexNotConfigured(symbol: string): void {
        this.logService.warn({ message: 'market index source not configured', identifier: INDEX, meta: { symbol } });
    }

    public indexFailed(symbol: string, error: unknown): void {
        this.logService.error({ message: 'market index failed', identifier: INDEX, meta: { symbol }, error });
    }

    public fundHistoryFailed(month: string, error: unknown): void {
        this.logService.error({ message: 'fund history month failed', identifier: FUND_HISTORY, meta: { month }, error });
    }

    public historyFailed(group: string, error: unknown): void {
        const providerMessage: string | null = error instanceof ProviderError ? error.providerMessage : null;
        this.logService.warn({
            message: 'historical price source failed',
            identifier: PRICE_HISTORY,
            meta: { group, providerMessage },
            error
        });
    }

    public historyRead(group: string, assets: number, dates: number, closes: number): void {
        this.logService.info({ message: 'historical prices read', identifier: PRICE_HISTORY, meta: { group, assets, dates, closes } });
    }

    public fundHistoryPruned(points: number, funds: number): void {
        this.logService.info({ message: 'fund history pruned', identifier: FUND_HISTORY, meta: { points, funds } });
    }

    public periodClosesEnsured(meta: Readonly<Record<string, number>>): void {
        this.logService.info({ message: 'period closes ensured', identifier: PERIOD_CLOSES, meta });
    }

    public periodClosesPruned(rows: number): void {
        this.logService.info({ message: 'period closes pruned', identifier: PERIOD_CLOSES, meta: { rows } });
    }

    public quoteRefreshFailed(assetId: string, error: unknown): void {
        this.logService.warn({
            message: 'on-demand quote refresh could not be published',
            identifier: QUOTE_REFRESH,
            meta: { assetId },
            error
        });
    }
}

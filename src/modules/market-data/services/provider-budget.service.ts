import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { marketDataConfig } from '../config/market-data.config';
import { ProviderUsageDomain, WindowReading } from '../domain/provider-usage.domain';
import { BudgetLimits, QuoteProviderId } from '../domain/market-data.types';
import { MarketDataLogService } from './market-data-log.service';
import { MarketDataMetricsService } from './market-data-metrics.service';

function scaledLimits(limits: BudgetLimits, share: number): BudgetLimits {
    if (share >= 1) {
        return limits;
    }
    return Object.fromEntries(
        Object.entries(limits).map(([window, limit]: [string, number]): [string, number] => [window, Math.floor(limit * share)])
    );
}

@Injectable()
export class ProviderBudgetService {
    public constructor(
        @Inject(marketDataConfig.KEY) private readonly config: ConfigType<typeof marketDataConfig>,
        private readonly usage: ProviderUsageDomain,
        private readonly logs: MarketDataLogService,
        private readonly metrics: MarketDataMetricsService
    ) {}

    public async reserve(provider: QuoteProviderId, calls: number, now: Date = new Date()): Promise<boolean> {
        return this.reserveWithin(provider, calls, 1, now);
    }

    public async reserveWithin(provider: QuoteProviderId, calls: number, share: number, now: Date = new Date()): Promise<boolean> {
        const limits: BudgetLimits = scaledLimits(this.config.LIMITS[provider], share);
        const readings: WindowReading[] | null = await this.usage.reserve(provider, calls, limits, now);
        if (readings === null) {
            this.logs.budgetRefused(provider, calls);
            return false;
        }
        for (const reading of readings) {
            this.metrics.budgetUsed(provider, reading.window, reading.used / reading.limit);
        }
        return true;
    }

    public async hasRoom(provider: QuoteProviderId, share: number, now: Date = new Date()): Promise<boolean> {
        return this.usage.hasRoom(provider, scaledLimits(this.config.LIMITS[provider], share), now);
    }

    public async pruneOldUsage(now: Date = new Date()): Promise<void> {
        await this.usage.pruneOld(now);
    }
}

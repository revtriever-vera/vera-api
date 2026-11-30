import { describe, expect, it, vi } from 'vitest';
import { parseMarketDataConfig } from '../config/market-data.config';
import { ProviderUsageDomain } from '../domain/provider-usage.domain';
import { MarketDataLogService } from './market-data-log.service';
import { MarketDataMetricsService } from './market-data-metrics.service';
import { ProviderBudgetService } from './provider-budget.service';

function rig(reserve: ReturnType<typeof vi.fn>): {
    service: ProviderBudgetService;
    budgetUsed: ReturnType<typeof vi.fn>;
    refused: ReturnType<typeof vi.fn>;
} {
    const budgetUsed: ReturnType<typeof vi.fn> = vi.fn();
    const refused: ReturnType<typeof vi.fn> = vi.fn();
    const service: ProviderBudgetService = new ProviderBudgetService(
        parseMarketDataConfig({ FINNHUB_LIMIT_MINUTE: '10' }),
        { reserve, pruneOld: vi.fn().mockResolvedValue(0) } as unknown as ProviderUsageDomain,
        { budgetRefused: refused } as unknown as MarketDataLogService,
        { budgetUsed } as unknown as MarketDataMetricsService
    );
    return { service, budgetUsed, refused };
}

describe('ProviderBudgetService', () => {
    it('grants a reservation within the limits and exposes the used ratio', async () => {
        const reserve: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([{ window: 'minute', used: 5, limit: 10 }]);
        const { service, budgetUsed } = rig(reserve);

        expect(await service.reserve('finnhub', 1)).toBe(true);
        expect(reserve).toHaveBeenCalledWith('finnhub', 1, { minute: 10 }, expect.any(Date));
        expect(budgetUsed).toHaveBeenCalledWith('finnhub', 'minute', 0.5);
    });

    it('a parte do orçamento corta o limite do mês: a brapi em 60% recusa a simulação e segue livre para a varredura', async () => {
        const reserve: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([{ window: 'month', used: 1, limit: 9000 }]);
        const hasRoom: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(false);
        const service: ProviderBudgetService = new ProviderBudgetService(
            parseMarketDataConfig({}),
            { reserve, hasRoom } as unknown as ProviderUsageDomain,
            { budgetRefused: vi.fn() } as unknown as MarketDataLogService,
            { budgetUsed: vi.fn() } as unknown as MarketDataMetricsService
        );

        await service.reserveWithin('brapi', 1, 0.6);
        await service.reserve('brapi', 1);
        expect(await service.hasRoom('brapi', 0.6)).toBe(false);

        expect(reserve).toHaveBeenNthCalledWith(1, 'brapi', 1, { month: 9000 }, expect.any(Date));
        expect(reserve).toHaveBeenNthCalledWith(2, 'brapi', 1, { month: 15_000 }, expect.any(Date));
        expect(hasRoom).toHaveBeenCalledWith('brapi', { month: 9000 }, expect.any(Date));
    });

    it('refuses and logs when the domain refuses', async () => {
        const { service, refused, budgetUsed } = rig(vi.fn().mockResolvedValue(null));

        expect(await service.reserve('finnhub', 3)).toBe(false);
        expect(refused).toHaveBeenCalledWith('finnhub', 3);
        expect(budgetUsed).not.toHaveBeenCalled();
    });

    it('prunes old usage through the domain', async () => {
        const { service } = rig(vi.fn());

        await expect(service.pruneOldUsage()).resolves.toBeUndefined();
    });
});

import { describe, expect, it, vi } from 'vitest';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { ExchangeRateDomain } from '../domain/exchange-rate.domain';
import { QuoteGroup } from '../domain/market-data.types';
import { ExchangeRatePort } from '../ports/exchange-rate.port';
import { CloseResult, HistoricalPriceSourcePort, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { HistoricalCloses, HistoricalPriceService, isRecentClosedMonth } from './historical-price.service';
import { MarketDataLogService } from './market-data-log.service';

const NOW: Date = new Date('2026-11-28T12:00:00Z');

function catalogAsset(id: string, market: string, quotesProvider: string): Asset {
    return { id, market, externalId: id, symbol: id, currency: 'BRL', quotesProvider } as Asset;
}

class FakeSource extends HistoricalPriceSourcePort {
    public readonly calls: { assets: string[]; dates: readonly string[] }[] = [];

    public constructor(public readonly group: QuoteGroup) {
        super();
    }

    public available(): boolean {
        return true;
    }

    public results(request: HistoryRequest): Promise<CloseResult[]> {
        this.calls.push({ assets: request.assets.map((item: ProviderAsset) => item.assetId), dates: request.dates });
        return Promise.resolve(
            request.assets.flatMap((item: ProviderAsset): CloseResult[] =>
                request.dates.map((date: string): CloseResult => ({
                    assetId: item.assetId,
                    date,
                    outcome: 'found',
                    close: {
                        assetId: item.assetId,
                        date,
                        price: '10',
                        adjustedPrice: null,
                        currency: 'BRL',
                        priceDate: date,
                        source: this.group
                    }
                }))
            )
        );
    }
}

function build(
    sources: HistoricalPriceSourcePort[],
    rates: Partial<ExchangeRateDomain> = {},
    port: Partial<ExchangeRatePort> = {}
): HistoricalPriceService {
    const catalog: AssetCatalogService = {
        findManyByIds: vi
            .fn()
            .mockResolvedValue([
                catalogAsset('petr4', 'B3', 'brapi'),
                catalogAsset('selic', 'TESOURO', 'tesouro'),
                catalogAsset('fundo', 'CVM', 'cvm'),
                catalogAsset('aapl', 'US', 'us_equities'),
                catalogAsset('bitcoin', 'CRYPTO', 'coingecko')
            ])
    } as unknown as AssetCatalogService;
    return new HistoricalPriceService(
        sources,
        catalog,
        rates as ExchangeRateDomain,
        port as ExchangeRatePort,
        { historyRead: vi.fn(), historyFailed: vi.fn(), rateFailed: vi.fn() } as unknown as MarketDataLogService
    );
}

describe('HistoricalPriceService', () => {
    it('só os 3 últimos meses fechados vão à brapi', () => {
        expect(
            ['2026-07-31', '2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30'].map((date: string) => isRecentClosedMonth(date, NOW))
        ).toEqual([false, true, true, true, false]);
    });

    it('manda cada ativo à fonte do seu grupo e nunca a exterior ou cripto', async () => {
        const brapi: FakeSource = new FakeSource('brapi');
        const tesouro: FakeSource = new FakeSource('tesouro');
        const cvm: FakeSource = new FakeSource('cvm');
        const dates: string[] = ['2025-01-31', '2026-10-31'];
        const requests: Map<string, string[]> = new Map(['petr4', 'selic', 'fundo', 'aapl', 'bitcoin'].map((id: string) => [id, dates]));

        const found: HistoricalCloses = await build([brapi, tesouro, cvm]).closes(requests, NOW);

        expect(brapi.calls).toEqual([{ assets: ['petr4'], dates: ['2026-10-31'] }]);
        expect(tesouro.calls).toEqual([{ assets: ['selic'], dates }]);
        expect(cvm.calls).toEqual([{ assets: ['fundo'], dates }]);
        expect([...found.keys()].sort()).toEqual(['fundo', 'petr4', 'selic']);
        expect(found.get('selic')?.get('2025-01-31')?.price).toBe('10');
    });

    it('uma fonte que falha fica sem preço, sem derrubar as outras', async () => {
        const broken: FakeSource = new FakeSource('tesouro');
        vi.spyOn(broken, 'results').mockRejectedValue(new Error('offline'));

        const found: HistoricalCloses = await build([broken, new FakeSource('cvm')]).closes(
            new Map([
                ['selic', ['2025-01-31']],
                ['fundo', ['2025-01-31']]
            ]),
            NOW
        );

        expect([...found.keys()]).toEqual(['fundo']);
    });

    it('câmbio da data: o guardado quando é da semana, senão a PTAX do dia, que fica guardada', async () => {
        const save: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
        const fetch: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValue({ currency: 'USD', date: '2020-01-31', brlPerUnit: '4.27', source: 'bcb-ptax' });
        const latestOnOrBefore: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce({ currency: 'USD', date: '2026-10-30', brlPerUnit: '5.40000000', source: 'bcb-ptax' })
            .mockResolvedValueOnce({ currency: 'USD', date: '2019-12-30', brlPerUnit: '4.01', source: 'bcb-ptax' });
        const service: HistoricalPriceService = build([], { latestOnOrBefore, save }, { fetch });

        expect((await service.rateOn('USD', '2026-10-31'))?.brlPerUnit).toBe('5.4');
        expect((await service.rateOn('USD', '2020-01-31'))?.brlPerUnit).toBe('4.27');
        expect(save).toHaveBeenCalledTimes(1);
        expect((await service.rateOn('BRL', '2020-01-31'))?.brlPerUnit).toBe('1');
    });
});

import { describe, expect, it, vi } from 'vitest';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { IssuerDirectoryService } from '../../issuers/services/issuer-directory.service';
import { ExchangeRateReaderService } from '../../market-data/services/exchange-rate-reader.service';
import { QuoteReaderService } from '../../market-data/services/quote-reader.service';
import { ManualPriceReaderService } from '../../positions/services/manual-price-reader.service';
import { HoldingMarketLoaderService } from './holding-market-loader.service';

describe('HoldingMarketLoaderService', () => {
    it('skips catalog and quote queries for empty inputs and maps stored quotes, manual prices, rates and issuers', async () => {
        const findManyByIds = vi.fn().mockResolvedValue([{ id: 'a1', market: 'B3' }]);
        const findById = vi.fn().mockResolvedValue({ id: 'a1' });
        const getLatest = vi
            .fn()
            .mockResolvedValue(
                new Map([['a1', { assetId: 'a1', price: '10', currency: 'BRL', priceDate: '2027-01-02', source: 'brapi', stale: false }]])
            );
        const pricesFor = vi
            .fn()
            .mockResolvedValue([{ assetId: 'a1', price: '11', currency: 'BRL', priceDate: '2027-01-01', stale: false }]);
        const latest = vi
            .fn()
            .mockResolvedValueOnce({ brlPerUnit: '5.50', date: '2027-01-02', source: 'bcb-ptax' })
            .mockResolvedValueOnce(null);
        const resolve = vi.fn().mockReturnValue({ name: 'Banco A' });
        const loader = new HoldingMarketLoaderService(
            { findById, findManyByIds } as unknown as AssetCatalogService,
            { getLatest } as unknown as QuoteReaderService,
            { pricesFor } as unknown as ManualPriceReaderService,
            { latest } as unknown as ExchangeRateReaderService,
            { resolve } as unknown as IssuerDirectoryService
        );

        await expect(loader.findAssets([])).resolves.toEqual([]);
        await expect(loader.loadPricing([], '2027-01-02')).resolves.toEqual({ quotes: [], manualPrices: [] });
        expect(findManyByIds).not.toHaveBeenCalled();
        expect(getLatest).not.toHaveBeenCalled();

        await expect(loader.findAsset('a1')).resolves.toEqual({ id: 'a1' });
        await expect(loader.findAssets(['a1', 'a1'])).resolves.toEqual([{ id: 'a1', market: 'B3' }]);
        expect(findManyByIds).toHaveBeenCalledWith(['a1']);
        const pricing = await loader.loadPricing([{ id: 'a1', market: 'B3' } as unknown as Asset], '2027-01-02');
        expect(pricing.quotes).toHaveLength(1);
        expect(pricing.manualPrices).toHaveLength(1);
        await expect(loader.loadUsdRate(new Date('2027-01-02T12:00:00Z'))).resolves.toEqual({
            brlPerUnit: '5.50',
            date: '2027-01-02',
            source: 'bcb-ptax'
        });
        await expect(loader.loadUsdRate(new Date('2027-01-02T12:00:00Z'))).resolves.toBeNull();
        expect(loader.issuerNameOf(null)).toBeNull();
        expect(loader.issuerNameOf('issuer-a')).toBe('Banco A');
    });
});

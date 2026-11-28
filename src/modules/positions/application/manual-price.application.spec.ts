import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { DateUtil } from '../../../shared/utils/date.util';
import { AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { ExchangeRateReaderService } from '../../market-data/services/exchange-rate-reader.service';
import { ManualPriceDomain } from '../domain/manual-price.domain';
import { ManualPrice, ManualPriceWrite } from '../domain/manual-prices.types';
import { ManualPricesLogService } from '../services/manual-prices-log.service';
import { ManualPriceWriterService } from '../services/manual-price-writer.service';
import { ManualPriceApplication } from './manual-price.application';

const TODAY: string = DateUtil.todayInBrazil();

function assetOf(market: string, currency: string): Record<string, unknown> {
    return { id: 'asset-1', symbol: 'AAPL', market, currency };
}

function setup(asset: Record<string, unknown>, rate: unknown = { currency: 'USD', brlPerUnit: '5', date: TODAY, source: 'bcb-ptax' }) {
    const save = vi.fn((write: ManualPriceWrite): Promise<ManualPrice> =>
        Promise.resolve({ ...write, updatedAt: new Date('2026-11-28T12:00:00Z') })
    );
    const remove = vi.fn().mockResolvedValue(true);
    const logs = { saved: vi.fn(), removed: vi.fn() };
    const latest = vi.fn().mockResolvedValue(rate);
    const domain: ManualPriceDomain = { save, remove } as unknown as ManualPriceDomain;
    const catalog: AssetCatalogService = { requireById: vi.fn().mockResolvedValue(asset) } as unknown as AssetCatalogService;
    const writer: ManualPriceWriterService = new ManualPriceWriterService(
        domain,
        catalog,
        { latest } as unknown as ExchangeRateReaderService,
        { getOrNull: () => ({ requestId: 'r', companyId: 'c', userId: 'u' }) } as unknown as AppContext,
        logs as unknown as ManualPricesLogService
    );
    const application: ManualPriceApplication = new ManualPriceApplication(
        writer,
        domain,
        catalog,
        logs as unknown as ManualPricesLogService
    );
    return { application, save, remove, logs, latest };
}

describe('ManualPriceApplication', () => {
    it('stores a price in the currency of the asset as entered', async () => {
        const { application, save, logs } = setup(assetOf('US', 'USD'));

        const view = await application.save('asset-1', { price: '200', currency: 'USD', priceDate: TODAY });

        expect(save).toHaveBeenCalledWith(
            expect.objectContaining({ assetId: 'asset-1', price: '200', currency: 'USD', enteredPrice: null, createdBy: 'u' })
        );
        expect(view).toMatchObject({ price: '200', currency: 'USD', priceDate: TODAY, stale: false, conversion: null });
        expect(logs.saved).toHaveBeenCalledWith({ market: 'US', ageDays: 0, converted: false });
    });

    it('converts a price in BRL for an asset in USD by the PTAX of the date and returns the conversion', async () => {
        const { application, save, latest } = setup(assetOf('CRYPTO', 'USD'));

        const view = await application.save('asset-1', { price: '1000', currency: 'BRL', priceDate: TODAY });

        expect(latest).toHaveBeenCalledWith('USD', new Date(`${TODAY}T12:00:00Z`));
        expect(save).toHaveBeenCalledWith(
            expect.objectContaining({ price: '200', currency: 'USD', enteredPrice: '1000', enteredCurrency: 'BRL' })
        );
        expect(view.conversion).toEqual({ fromPrice: '1000', fromCurrency: 'BRL', rate: '5', rateDate: TODAY });
    });

    it('refuses an asset of Tesouro or CVM', async () => {
        await expect(
            setup(assetOf('TESOURO', 'BRL')).application.save('asset-1', { price: '1', currency: 'BRL', priceDate: TODAY })
        ).rejects.toMatchObject({
            code: 'manual-price.market_not_supported'
        });
        await expect(
            setup(assetOf('CVM', 'BRL')).application.save('asset-1', { price: '1', currency: 'BRL', priceDate: TODAY })
        ).rejects.toMatchObject({
            code: 'manual-price.market_not_supported'
        });
    });

    it('refuses a price in USD for an asset in BRL', async () => {
        await expect(
            setup(assetOf('B3', 'BRL')).application.save('asset-1', { price: '1', currency: 'USD', priceDate: TODAY })
        ).rejects.toMatchObject({
            code: 'manual-price.currency_not_supported'
        });
    });

    it('refuses a price in BRL when no PTAX covers the date', async () => {
        const { application, save } = setup(assetOf('US', 'USD'), null);

        await expect(application.save('asset-1', { price: '1', currency: 'BRL', priceDate: TODAY })).rejects.toMatchObject({
            code: 'manual-price.exchange_rate_missing'
        });
        expect(save).not.toHaveBeenCalled();
    });

    it('removes the price and logs whether there was one', async () => {
        const { application, remove, logs } = setup(assetOf('US', 'USD'));

        await application.remove('asset-1');

        expect(remove).toHaveBeenCalledWith('asset-1');
        expect(logs.removed).toHaveBeenCalledWith(true);
    });
});

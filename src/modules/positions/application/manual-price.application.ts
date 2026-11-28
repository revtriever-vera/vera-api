import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DateUtil } from '../../../shared/utils/date.util';
import { divDecimal } from '../../../shared/utils/decimal.util';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { ExchangeRateReaderService, StoredRate } from '../../market-data/services/exchange-rate-reader.service';
import { ManualPriceDomain } from '../domain/manual-price.domain';
import { manualPriceAgeInDays } from '../domain/manual-price-staleness';
import { toManualPriceView } from '../domain/manual-price.mapper';
import {
    MANUAL_PRICE_CURRENCIES,
    MANUAL_PRICE_SCALE,
    MANUAL_PRICE_UNSUPPORTED_MARKETS,
    ManualPrice,
    ManualPriceView,
    ManualPriceWrite,
    SaveManualPriceInput
} from '../domain/manual-prices.types';
import {
    ManualPriceCurrencyNotSupportedError,
    ManualPriceExchangeRateMissingError,
    ManualPriceMarketNotSupportedError
} from '../domain/positions.errors';
import { ManualPricesLogService } from '../services/manual-prices-log.service';

type PricePart = Pick<ManualPriceWrite, 'price' | 'currency' | 'enteredPrice' | 'enteredCurrency' | 'exchangeRate' | 'exchangeRateDate'>;

function asEnteredPartOf(price: string, currency: string): PricePart {
    return { price, currency, enteredPrice: null, enteredCurrency: null, exchangeRate: null, exchangeRateDate: null };
}

function convertedPartOf(input: SaveManualPriceInput, currency: string, rate: StoredRate): PricePart {
    return {
        price: divDecimal(input.price, rate.brlPerUnit, MANUAL_PRICE_SCALE),
        currency,
        enteredPrice: input.price,
        enteredCurrency: input.currency,
        exchangeRate: rate.brlPerUnit,
        exchangeRateDate: rate.date
    };
}

@Injectable()
export class ManualPriceApplication {
    public constructor(
        private readonly prices: ManualPriceDomain,
        private readonly catalog: AssetCatalogService,
        private readonly rates: ExchangeRateReaderService,
        private readonly context: AppContext,
        private readonly logs: ManualPricesLogService
    ) {}

    public async save(assetId: string, input: SaveManualPriceInput): Promise<ManualPriceView> {
        const asset: Asset = await this.catalog.requireById(assetId);
        if (MANUAL_PRICE_UNSUPPORTED_MARKETS.has(asset.market)) {
            throw new ManualPriceMarketNotSupportedError(asset.id, asset.market);
        }
        const part: PricePart = await this.pricePartOf(asset, input);
        const saved: ManualPrice = await this.prices.save({
            assetId: asset.id,
            priceDate: input.priceDate,
            createdBy: this.context.getOrNull()?.userId ?? null,
            ...part
        });
        const today: string = DateUtil.todayInBrazil();
        this.logs.saved({
            market: asset.market,
            ageDays: manualPriceAgeInDays(saved.priceDate, today),
            converted: part.enteredCurrency !== null
        });
        return toManualPriceView(saved, asset.market, today);
    }

    public async remove(assetId: string): Promise<void> {
        this.logs.removed(await this.prices.remove(assetId));
    }

    public async list(): Promise<readonly ManualPriceView[]> {
        const stored: ManualPrice[] = await this.prices.listAll();
        const assets: Asset[] = await this.catalog.findManyByIds(stored.map((price: ManualPrice): string => price.assetId));
        const marketById: ReadonlyMap<string, string> = new Map(assets.map((asset: Asset): [string, string] => [asset.id, asset.market]));
        const today: string = DateUtil.todayInBrazil();
        return stored.map((price: ManualPrice): ManualPriceView => toManualPriceView(price, marketById.get(price.assetId) ?? '', today));
    }

    private async pricePartOf(asset: Asset, input: SaveManualPriceInput): Promise<PricePart> {
        if (input.currency === asset.currency) {
            return asEnteredPartOf(input.price, asset.currency);
        }
        if (input.currency !== MANUAL_PRICE_CURRENCIES.brl) {
            throw new ManualPriceCurrencyNotSupportedError(input.currency, asset.currency);
        }
        return convertedPartOf(input, asset.currency, await this.rateFor(asset.currency, input.priceDate));
    }

    private async rateFor(currency: string, priceDate: string): Promise<StoredRate> {
        const rate: StoredRate | null = await this.rates.latest(currency, new Date(`${priceDate}T12:00:00Z`));
        if (rate === null) {
            throw new ManualPriceExchangeRateMissingError(currency, priceDate);
        }
        return rate;
    }
}

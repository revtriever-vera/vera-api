import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { JsonObject } from '../../../core/llm/llm.types';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { DateUtil } from '../../../shared/utils/date.util';
import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { QuoteReaderService, StoredQuote } from '../../market-data/services/quote-reader.service';
import {
    MANUAL_PRICE_CURRENCIES,
    MANUAL_PRICE_MAX_AGE_DAYS,
    MANUAL_PRICE_PATTERN,
    ManualPriceWriterService
} from '../../positions/services/manual-price-writer.service';
import { Position, PositionReaderService } from '../../positions/services/position-reader.service';
import { InvestmentImportPreviewDomain } from '../domain/investment-import-preview.domain';
import { CRYPTO_MARKET, US_MARKET } from '../domain/investment-import.types';
import { ParsedInvestmentStatement } from '../domain/investment-statement.types';
import { MatchedPrice, PriceMatch, PricedAsset, matchPrices } from '../domain/price-update/price-matching';
import { PRICE_KINDS, PriceReading, ReadPrice, priceReadingOf } from '../domain/price-update/price-reading';
import { priceUpdateDoneText, priceUpdateSummary } from '../domain/price-update/price-update-texts';
import { PriceUpdateItem, PriceUpdatePayload, priceUpdatePayloadSchema } from '../validation/price-update-payload.schema';
import { InvestmentImportLogService } from './investment-import-log.service';

export const MANUAL_PRICE_UPDATE_TOOL: string = 'manual_price_update';

const STATE_GONE: string = 'gone';
const CURRENCIES: ReadonlySet<string> = new Set<string>(Object.values(MANUAL_PRICE_CURRENCIES));

export interface PriceUpdateProposal {
    readonly summary: string;
    readonly payload: JsonObject;
}

function symbolsOf(prices: readonly ReadPrice[], kind: ReadPrice['kind']): string[] {
    return prices.filter((price: ReadPrice): boolean => price.kind === kind).map((price: ReadPrice): string => price.symbol);
}

function heldOf(positions: readonly Position[]): Map<string, string> {
    const held: Map<string, string> = new Map();
    for (const position of positions) {
        const before: string = held.get(position.assetId) ?? '0';
        held.set(position.assetId, DecimalUtil.of(before).plus(DecimalUtil.of(position.quantity)).toString());
    }
    return held;
}

function itemOf(price: MatchedPrice): PriceUpdateItem {
    return {
        assetId: price.assetId,
        price: price.price,
        currency: price.currency === MANUAL_PRICE_CURRENCIES.usd ? MANUAL_PRICE_CURRENCIES.usd : MANUAL_PRICE_CURRENCIES.brl,
        priceDate: price.priceDate
    };
}

@Injectable()
export class PriceUpdateAssistantService {
    public constructor(
        private readonly catalog: AssetCatalogService,
        private readonly positions: PositionReaderService,
        private readonly quotes: QuoteReaderService,
        private readonly writer: ManualPriceWriterService,
        private readonly previews: InvestmentImportPreviewDomain,
        private readonly context: AppContext,
        private readonly logs: InvestmentImportLogService
    ) {}

    public async propose(statement: ParsedInvestmentStatement, previewId: string): Promise<PriceUpdateProposal | null> {
        const reading: PriceReading | null = priceReadingOf(statement, {
            today: DateUtil.todayInBrazil(),
            maxAgeDays: MANUAL_PRICE_MAX_AGE_DAYS,
            pricePattern: MANUAL_PRICE_PATTERN,
            currencies: CURRENCIES
        });
        const match: PriceMatch | null = reading === null ? null : await this.matchOf(reading);
        if (match === null) {
            return null;
        }
        const payload: PriceUpdatePayload = { previewId, prices: match.updates.map(itemOf) };
        this.logs.priceUpdateProposed({ previewId, prices: match.updates.length, fresh: match.fresh.length });
        return { summary: this.summaryOf(match), payload };
    }

    public async stateOf(payload: JsonObject): Promise<string> {
        const parsed: PriceUpdatePayload = priceUpdatePayloadSchema.parse(payload);
        if ((await this.previews.findOpen(parsed.previewId)) === null) {
            return STATE_GONE;
        }
        const held: ReadonlyMap<string, string> = heldOf(await this.positions.listForCompany(ANY_HOLDER));
        return parsed.prices.map((item: PriceUpdateItem): string => `${item.assetId}:${held.get(item.assetId) ?? '0'}`).join('|');
    }

    public async confirm(payload: JsonObject): Promise<string> {
        const parsed: PriceUpdatePayload = priceUpdatePayloadSchema.parse(payload);
        let converted: number = 0;
        for (const item of parsed.prices) {
            const saved: Awaited<ReturnType<ManualPriceWriterService['save']>> = await this.writer.save(item.assetId, {
                price: item.price,
                currency: item.currency,
                priceDate: item.priceDate
            });
            converted += saved.conversion === null ? 0 : 1;
        }
        this.logs.priceUpdateConfirmed({ previewId: parsed.previewId, prices: parsed.prices.length, converted });
        return priceUpdateDoneText(parsed.prices.length, this.context.get().locale);
    }

    private async matchOf(reading: PriceReading): Promise<PriceMatch | null> {
        const assets: ReadonlyMap<string, PricedAsset> = await this.assetsOf(reading.prices);
        const held: ReadonlyMap<string, string> = heldOf(await this.positions.listForCompany(ANY_HOLDER));
        const ids: string[] = [...assets.values()].map((asset: PricedAsset): string => asset.id);
        const quotes: ReadonlyMap<string, StoredQuote> = ids.length === 0 ? new Map() : await this.quotes.getLatest(ids);
        const fresh: Set<string> = new Set(
            [...quotes.values()].filter((quote: StoredQuote): boolean => !quote.stale).map((quote: StoredQuote): string => quote.assetId)
        );
        return matchPrices(reading, { assets, held, fresh });
    }

    private async assetsOf(prices: readonly ReadPrice[]): Promise<ReadonlyMap<string, PricedAsset>> {
        const us: Asset[] = await this.catalog.findManyByMarketAndExternalIds(US_MARKET, symbolsOf(prices, PRICE_KINDS.us));
        const found: Map<string, PricedAsset> = new Map(us.map((asset: Asset): [string, PricedAsset] => [asset.externalId, asset]));
        const coins: string[] = prices
            .map((price: ReadPrice): string => price.symbol)
            .filter((symbol: string): boolean => !found.has(symbol));
        const crypto: Asset[] = coins.length === 0 ? [] : await this.catalog.findBestByMarketAndSymbols(CRYPTO_MARKET, coins);
        for (const asset of crypto) {
            found.set(asset.symbol, asset);
        }
        return found;
    }

    private summaryOf(match: PriceMatch): string {
        return priceUpdateSummary(
            {
                updates: match.updates,
                fresh: match.fresh.map((price: MatchedPrice): string => price.symbol),
                priceDate: match.updates[0]?.priceDate ?? DateUtil.todayInBrazil()
            },
            this.context.get().locale
        );
    }
}

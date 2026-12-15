import { Injectable } from '@nestjs/common';
import { HolderFilter } from '../../../shared/holder/holder-filter';
import { DateUtil } from '../../../shared/utils/date.util';
import { decimalStringOf } from '../../../shared/utils/decimal.util';
import { Asset, AssetCatalogService, AssetProfile } from '../../catalog/services/asset-catalog.service';
import { IssuerDirectoryService, ResolvedIssuer } from '../../issuers/services/issuer-directory.service';
import { FixedIncomeValuationService, ValuedTitle } from '../../fixed-income/services/fixed-income-valuation.service';
import { ExchangeRateReaderService, StoredRate } from '../../market-data/services/exchange-rate-reader.service';
import { QuoteReaderService, StoredQuote } from '../../market-data/services/quote-reader.service';
import { ManualPriceReaderService, StoredManualPrice } from '../../positions/services/manual-price-reader.service';
import { DeclaredPosition, Position, PositionReaderService } from '../../positions/services/position-reader.service';
import {
    INDEX_DATA_MISSING_STATUS,
    PortfolioSourceData,
    SourceDeclaration,
    SourceAsset,
    SourceManualPrice,
    SourcePosition,
    SourceQuote,
    SourceRate,
    SourceTitle,
    USD_CURRENCY
} from '../domain/portfolio.types';
import { PortfolioSourcePort } from '../ports/portfolio-source.port';
import { ClassInputs, PortfolioClassInputsService } from '../services/portfolio-class-inputs.service';

interface MarketInputs {
    readonly assets: readonly SourceAsset[];
    readonly quotes: readonly SourceQuote[];
    readonly manualPrices: readonly SourceManualPrice[];
}

interface PricedAssets {
    readonly assets: Asset[];
    readonly manualPrices: readonly StoredManualPrice[];
}

type SourceRows = [readonly Position[], readonly ValuedTitle[], ClassInputs, StoredRate | null, readonly DeclaredPosition[]];

function declarationOf(row: DeclaredPosition): SourceDeclaration {
    return {
        id: row.id,
        product: row.product,
        institution: row.institution,
        amountCents: Number(row.amountCents),
        currency: row.currency,
        asOf: DateUtil.todayInBrazil(row.createdAt),
        typeGroup: row.typeGroup,
        assetId: row.assetId
    };
}

@Injectable()
export class ModulesPortfolioSourceDriver extends PortfolioSourcePort {
    public constructor(
        private readonly positions: PositionReaderService,
        private readonly fixedIncome: FixedIncomeValuationService,
        private readonly catalog: AssetCatalogService,
        private readonly quotes: QuoteReaderService,
        private readonly rates: ExchangeRateReaderService,
        private readonly classInputs: PortfolioClassInputsService,
        private readonly issuers: IssuerDirectoryService,
        private readonly manualPrices: ManualPriceReaderService
    ) {
        super();
    }

    public async load(filter: HolderFilter): Promise<PortfolioSourceData> {
        const now: Date = new Date();
        const [positions, titles, classInputs, usdRate, declared]: SourceRows = await Promise.all([
            this.positions.listForCompany(filter),
            this.fixedIncome.valueAll(now, filter),
            this.classInputs.load(),
            this.rates.latest(USD_CURRENCY, now),
            this.positions.declaredForCompany(filter)
        ]);
        const market: MarketInputs = await this.loadMarket(positions, declared, DateUtil.todayInBrazil(now));
        return {
            ...this.baseOf(classInputs, now),
            positions: positions.map((position: Position): SourcePosition => this.positionOf(position)),
            declaredPositions: declared.map(declarationOf),
            ...market,
            titles: titles.map((entry: ValuedTitle): SourceTitle => this.titleOf(entry)),
            classes: classInputs.classes,
            assignments: classInputs.assignments,
            usdRate: usdRate === null ? null : this.rateOf(usdRate)
        };
    }

    private baseOf(classInputs: ClassInputs, now: Date): Pick<PortfolioSourceData, 'asOf' | 'baseCurrency' | 'toleranceBps'> {
        return { asOf: DateUtil.todayInBrazil(now), baseCurrency: classInputs.baseCurrency, toleranceBps: classInputs.toleranceBps };
    }

    private async loadMarket(positions: readonly Position[], declared: readonly DeclaredPosition[], today: string): Promise<MarketInputs> {
        const declaredIds: string[] = declared.flatMap((row: DeclaredPosition): string[] => (row.assetId === null ? [] : [row.assetId]));
        if (positions.length === 0 && declaredIds.length === 0) {
            return { assets: [], quotes: [], manualPrices: [] };
        }
        const assetIds: string[] = positions.map((position: Position): string => position.assetId);
        const [priced, quotes]: [PricedAssets, ReadonlyMap<string, StoredQuote>] = await Promise.all([
            this.loadPricedAssets(assetIds, declaredIds, today),
            assetIds.length === 0 ? new Map<string, StoredQuote>() : this.quotes.getLatest(assetIds)
        ]);
        return {
            assets: priced.assets.map((asset: Asset): SourceAsset => this.assetOf(asset)),
            quotes: [...quotes.values()].map((quote: StoredQuote): SourceQuote => ({ ...quote })),
            manualPrices: priced.manualPrices.map((manual: StoredManualPrice): SourceManualPrice => ({ ...manual }))
        };
    }

    private async loadPricedAssets(assetIds: readonly string[], declaredIds: readonly string[], today: string): Promise<PricedAssets> {
        const assets: Asset[] = await this.catalog.findManyByIds([...new Set([...assetIds, ...declaredIds])]);
        const priced: Set<string> = new Set(assetIds);
        const subjects: Asset[] = assets.filter((asset: Asset): boolean => priced.has(asset.id));
        return { assets, manualPrices: subjects.length === 0 ? [] : await this.manualPrices.pricesFor(subjects, today) };
    }

    private positionOf(position: Position): SourcePosition {
        return {
            id: position.id,
            assetId: position.assetId,
            quantity: decimalStringOf(position.quantity),
            isSample: position.isSample,
            holderUserId: position.holderUserId
        };
    }

    private assetOf(asset: Asset): SourceAsset {
        const profile: AssetProfile = this.catalog.profileOf(asset);
        return {
            id: asset.id,
            symbol: asset.symbol,
            name: asset.name,
            market: asset.market,
            typeGroup: asset.typeGroup,
            currency: asset.currency,
            quantityDecimals: asset.quantityDecimals,
            dollarExposure: asset.dollarExposure,
            assetKind: asset.kind,
            sector: profile.sector,
            issuerGroupId: profile.issuerGroupId
        };
    }

    private titleOf(entry: ValuedTitle): SourceTitle {
        const issuerId: string | null = entry.title.issuerId;
        const issuer: ResolvedIssuer | null = issuerId === null ? null : this.issuers.resolve(issuerId);
        return {
            id: entry.title.id,
            name: entry.title.name,
            titleKind: entry.title.kind,
            liquidity: entry.title.liquidity,
            issuerId,
            issuerGroupId: issuer?.groupId ?? null,
            indexDataMissing: entry.valuation.status === INDEX_DATA_MISSING_STATUS,
            valueMinor: entry.valuation.valueMinor,
            currency: entry.valuation.currency,
            estimated: entry.valuation.estimated,
            matured: entry.valuation.matured,
            source: entry.valuation.source,
            asOf: entry.valuation.asOf,
            isSample: entry.title.isSample,
            holderUserId: entry.title.holderUserId
        };
    }

    private rateOf(rate: StoredRate): SourceRate {
        return { brlPerUnit: rate.brlPerUnit, date: rate.date, source: rate.source };
    }
}

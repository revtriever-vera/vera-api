import { Injectable } from '@nestjs/common';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { DateUtil } from '../../../shared/utils/date.util';
import { decimalStringOf } from '../../../shared/utils/decimal.util';
import { ClassAssignment, ClassAssignmentService } from '../../allocation/services/class-assignment.service';
import { PortfolioSettingsReaderService, PortfolioSettingsView } from '../../allocation/services/portfolio-settings-reader.service';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { DatedValuation, FixedIncomeValuationService, TitleHistory } from '../../fixed-income/services/fixed-income-valuation.service';
import { HistoricalClose, HistoricalCloses, HistoricalPriceService } from '../../market-data/services/historical-price.service';
import { HistoryOperation, InvestmentOperationsReaderService } from '../../positions/services/investment-operations-reader.service';
import { Position, PositionReaderService } from '../../positions/services/position-reader.service';
import { HistoryAssetRow, HistoryPositionRow, HistoryTitleRow } from '../domain/history-inputs';
import { DatedPrice } from '../domain/history-rebuild.types';
import { DatedPrices, DatedRates, HistorySourceData, HistorySourcePort } from '../ports/history-source.port';

const POSITION_SUBJECT: string = 'position';
const FIXED_INCOME_SUBJECT: string = 'fixed_income';
const VALUATION_OK: string = 'ok';

export function positionRowOf(position: Position): HistoryPositionRow {
    return {
        id: position.id,
        assetId: position.assetId,
        holderUserId: position.holderUserId,
        quantity: decimalStringOf(position.quantity),
        averagePrice: position.averagePrice === null ? null : decimalStringOf(position.averagePrice),
        createdOn: DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE, new Date(position.createdAt))
    };
}

function titleRowOf(history: TitleHistory): HistoryTitleRow {
    return {
        titleId: history.title.id,
        currency: history.title.currency,
        valuations: history.valuations.map((point: DatedValuation) => ({
            date: point.date,
            valueMinor: point.valuation.valueMinor,
            estimated: point.valuation.estimated || point.valuation.status !== VALUATION_OK
        }))
    };
}

function classesBy(assignments: readonly ClassAssignment[], subjectType: string): Map<string, string> {
    return new Map<string, string>(
        assignments
            .filter((assignment: ClassAssignment): boolean => assignment.subjectType === subjectType)
            .map((assignment: ClassAssignment): [string, string] => [assignment.subjectId, assignment.classId])
    );
}

type LoadedParts = [HistoryPositionRow[], readonly HistoryOperation[], TitleHistory[], readonly ClassAssignment[], PortfolioSettingsView];

function classMapsOf(assignments: readonly ClassAssignment[]): Pick<HistorySourceData, 'classByPosition' | 'classByTitle'> {
    return { classByPosition: classesBy(assignments, POSITION_SUBJECT), classByTitle: classesBy(assignments, FIXED_INCOME_SUBJECT) };
}

function pricesOf(byDate: ReadonlyMap<string, HistoricalClose>): Map<string, DatedPrice> {
    return new Map<string, DatedPrice>(
        [...byDate.values()].map((close: HistoricalClose): [string, DatedPrice] => [
            close.date,
            { price: close.price, priceDate: close.priceDate }
        ])
    );
}

@Injectable()
export class ModulesHistorySourceDriver extends HistorySourcePort {
    public constructor(
        private readonly positions: PositionReaderService,
        private readonly operations: InvestmentOperationsReaderService,
        private readonly fixedIncome: FixedIncomeValuationService,
        private readonly assignments: ClassAssignmentService,
        private readonly settings: PortfolioSettingsReaderService,
        private readonly catalog: AssetCatalogService,
        private readonly prices: HistoricalPriceService
    ) {
        super();
    }

    public async load(lastDate: string): Promise<HistorySourceData> {
        const [positions, operations, titles, assignments, settings]: LoadedParts = await Promise.all([
            this.realPositions(),
            this.operations.historyOperations(),
            this.fixedIncome.monthEndHistory(lastDate),
            this.assignments.listForCompany(),
            this.settings.get()
        ]);
        return {
            baseCurrency: settings.baseCurrency,
            positions,
            operations,
            assets: await this.assetRows(positions),
            titles: titles.map(titleRowOf),
            ...classMapsOf(assignments)
        };
    }

    public async closes(requests: ReadonlyMap<string, readonly string[]>, now: Date): Promise<DatedPrices> {
        const found: HistoricalCloses = await this.prices.closes(requests, now);
        return new Map<string, Map<string, DatedPrice>>(
            [...found.entries()].map(([assetId, byDate]): [string, Map<string, DatedPrice>] => [assetId, pricesOf(byDate)])
        );
    }

    public async rates(currencies: readonly string[], dates: readonly string[]): Promise<DatedRates> {
        const pairs: [string, string][] = currencies.flatMap((currency: string): [string, string][] =>
            dates.map((date: string): [string, string] => [currency, date])
        );
        const rates: Map<string, Map<string, string>> = new Map<string, Map<string, string>>();
        for (const [currency, date] of pairs) {
            const byDate: Map<string, string> = rates.get(currency) ?? new Map<string, string>();
            const rate: { readonly brlPerUnit: string } | null = await this.prices.rateOn(currency, date);
            if (rate !== null) {
                byDate.set(date, rate.brlPerUnit);
            }
            rates.set(currency, byDate);
        }
        return rates;
    }

    private async realPositions(): Promise<HistoryPositionRow[]> {
        const positions: readonly Position[] = await this.positions.listForCompany(ANY_HOLDER);
        return positions.filter((position: Position): boolean => !position.isSample).map(positionRowOf);
    }

    private async assetRows(positions: readonly HistoryPositionRow[]): Promise<Map<string, HistoryAssetRow>> {
        const ids: string[] = [...new Set<string>(positions.map((position: HistoryPositionRow): string => position.assetId))];
        const assets: Asset[] = ids.length === 0 ? [] : await this.catalog.findManyByIds(ids);
        return new Map<string, HistoryAssetRow>(
            assets.map((asset: Asset): [string, HistoryAssetRow] => [
                asset.id,
                { id: asset.id, currency: asset.currency, market: asset.market }
            ])
        );
    }
}

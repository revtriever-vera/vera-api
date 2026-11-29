import { Injectable } from '@nestjs/common';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { FixedIncomeTitle, FixedIncomeValuationService } from '../../fixed-income/services/fixed-income-valuation.service';
import { HistoricalPriceService } from '../../market-data/services/historical-price.service';
import { PortfolioSnapshot, PortfolioSnapshotService } from '../../portfolio/services/portfolio-snapshot.service';
import { AllOperations, InvestmentOperationsReaderService } from '../../positions/services/investment-operations-reader.service';
import { Position, PositionReaderService } from '../../positions/services/position-reader.service';
import { EvolutionTitleRow, RatePair } from '../domain/evolution.types';
import { EvolutionSourceData, EvolutionSourcePort, RateTable, rateKeyOf } from '../ports/evolution-source.port';
import { positionRowOf } from './modules-history-source.driver';

type LoadedParts = [PortfolioSnapshot, readonly Position[], AllOperations, FixedIncomeTitle[]];

function titleRowOf(title: FixedIncomeTitle): EvolutionTitleRow {
    return {
        titleId: title.id,
        currency: title.currency,
        appliedMinor: title.appliedMinor,
        appliedAt: title.appliedAt,
        maturityDate: title.maturityDate
    };
}

@Injectable()
export class ModulesEvolutionSourceDriver extends EvolutionSourcePort {
    public constructor(
        private readonly snapshots: PortfolioSnapshotService,
        private readonly positions: PositionReaderService,
        private readonly operations: InvestmentOperationsReaderService,
        private readonly fixedIncome: FixedIncomeValuationService,
        private readonly prices: HistoricalPriceService
    ) {
        super();
    }

    public async load(): Promise<EvolutionSourceData> {
        const [overview, positions, operations, titles]: LoadedParts = await Promise.all([
            this.snapshots.build(ANY_HOLDER),
            this.positions.listForCompany(ANY_HOLDER),
            this.operations.allOperations(),
            this.fixedIncome.realTitles()
        ]);
        return {
            overview,
            positions: positions.filter((position: Position): boolean => !position.isSample).map(positionRowOf),
            quantityOperations: operations.history,
            cashOperations: operations.records,
            titles: titles.map(titleRowOf)
        };
    }

    public async rates(pairs: readonly RatePair[]): Promise<RateTable> {
        const table: Map<string, string> = new Map<string, string>();
        for (const pair of pairs) {
            const rate: { readonly brlPerUnit: string } | null = await this.prices.rateOn(pair.currency, pair.date);
            if (rate !== null) {
                table.set(rateKeyOf(pair.currency, pair.date), rate.brlPerUnit);
            }
        }
        return table;
    }
}

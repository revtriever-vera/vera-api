import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { DateUtil } from '../../../shared/utils/date.util';
import { AssetPeriodCloseService, EnsureSummary } from '../../market-data/services/asset-period-close.service';
import { isSimulationEligible, SIMULATION_WEEKS, simulatedAssetIdsOf, simulationCurrenciesOf } from '../domain/simulation-inputs';
import { EvolutionLoaded, hasImportedOperations, PortfolioEvolutionReaderService } from '../services/portfolio-evolution-reader.service';
import { PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';

@Injectable()
export class PortfolioSimulationPricesApplication {
    public constructor(
        private readonly reader: PortfolioEvolutionReaderService,
        private readonly closes: AssetPeriodCloseService,
        private readonly publisher: PortfolioWatchPublisherService,
        private readonly logs: PortfolioWatchLogService
    ) {}

    public async request(companyId: string): Promise<void> {
        await this.publisher.requestSimulationPrices(companyId);
    }

    @AsCompany()
    public async ensurePrices(_companyId: string, now: Date = new Date()): Promise<EnsureSummary | null> {
        const loaded: EvolutionLoaded = await this.reader.load(DateUtil.todayInBrazil(now));
        if (!isSimulationEligible(hasImportedOperations(loaded.data), loaded.history.size)) {
            this.logs.simulationPricesSkipped(loaded.history.size);
            return null;
        }
        const { holdings, baseCurrency } = loaded.data.overview;
        const assetIds: string[] = simulatedAssetIdsOf(holdings);
        const weeks: string[] = this.closes.closedWeekEnds(SIMULATION_WEEKS, now);
        const summary: EnsureSummary = await this.closes.ensure(assetIds, weeks, simulationCurrenciesOf(holdings, baseCurrency), now);
        this.logs.simulationPricesEnsured(assetIds.length, summary);
        return summary;
    }
}

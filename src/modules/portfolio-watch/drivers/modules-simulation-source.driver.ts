import { Injectable } from '@nestjs/common';
import { FixedIncomeCurveFactorService, TitleCurveFactors } from '../../fixed-income/services/fixed-income-curve-factor.service';
import { AssetPeriodCloseService, PeriodCloseView, StoredPeriodClose } from '../../market-data/services/asset-period-close.service';
import { SimulationClose, SimulationSourceData } from '../domain/simulation.types';
import { SimulationRequest, SimulationSourcePort } from '../ports/simulation-source.port';

function closeOf(row: StoredPeriodClose): SimulationClose {
    return {
        assetId: row.assetId,
        periodEnd: row.periodEnd,
        price: row.price,
        adjustedPrice: row.adjustedPrice,
        currency: row.currency,
        missed: row.missed
    };
}

@Injectable()
export class ModulesSimulationSourceDriver extends SimulationSourcePort {
    public constructor(
        private readonly closes: AssetPeriodCloseService,
        private readonly curves: FixedIncomeCurveFactorService
    ) {
        super();
    }

    public weekEnds(count: number, now: Date): string[] {
        return this.closes.closedWeekEnds(count, now);
    }

    public async load(request: SimulationRequest): Promise<SimulationSourceData> {
        const [view, factors]: [PeriodCloseView, TitleCurveFactors] = await Promise.all([
            this.closes.view(request.assetIds, request.weeks, request.now),
            this.curves.factorsOf(request.titleIds, request.weeks, request.today)
        ]);
        return {
            weeks: request.weeks,
            closes: view.stored.map(closeOf),
            pending: view.missing,
            freeHistory: view.freeHistory,
            rates: await this.ratesOf(request),
            factors
        };
    }

    private async ratesOf(request: SimulationRequest): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
        const entries: [string, ReadonlyMap<string, string>][] = [];
        for (const currency of request.currencies) {
            entries.push([currency, await this.closes.storedRates(currency, request.weeks)]);
        }
        return new Map<string, ReadonlyMap<string, string>>(entries);
    }
}

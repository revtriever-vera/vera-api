import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { MetricsService } from '../../../core/observability/metrics.service';
import { MANUAL_PRICE_ACTIONS } from '../domain/manual-prices.types';

const MANUAL_PRICE: string = 'positions-manual-price';
const MANUAL_PRICES_TOTAL: string = 'vera_manual_prices_total';

export interface ManualPriceSavedFacts {
    readonly market: string;
    readonly ageDays: number;
    readonly converted: boolean;
}

@Injectable()
export class ManualPricesLogService {
    public constructor(
        private readonly logService: LogService,
        private readonly metrics: MetricsService
    ) {}

    public saved(facts: ManualPriceSavedFacts): void {
        this.logService.info({ message: 'manual price saved', identifier: MANUAL_PRICE, meta: { ...facts } });
        this.metrics.count(MANUAL_PRICES_TOTAL, { action: MANUAL_PRICE_ACTIONS.saved, market: facts.market });
    }

    public removed(found: boolean): void {
        this.logService.info({ message: 'manual price removed', identifier: MANUAL_PRICE, meta: { found } });
        this.metrics.count(MANUAL_PRICES_TOTAL, { action: MANUAL_PRICE_ACTIONS.removed });
    }
}

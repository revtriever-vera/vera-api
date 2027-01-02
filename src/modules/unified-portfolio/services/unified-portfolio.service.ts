import { Injectable } from '@nestjs/common';
import { BalanceRecord, InvestmentBalancesService } from '../../investment-balances/services/investment-balances.service';
import { GroupedHoldingsSnapshot, HoldingGroupsService } from '../../portfolio/services/holding-groups.service';
import { buildUnifiedPortfolio } from '../domain/unified-portfolio';
import { UnifiedPortfolio } from '../domain/unified-portfolio.types';

export { REPLACED_BY_REASONS, UNIFIED_ITEM_KINDS, UNIFIED_VALUE_SOURCES } from '../domain/unified-portfolio.types';
export type {
    ReplacedByReason,
    UnifiedGroupSummary,
    UnifiedItemKind,
    UnifiedPortfolio,
    UnifiedPortfolioItem,
    UnifiedPortfolioQuality,
    UnifiedReplacedItem,
    UnifiedValueSource
} from '../domain/unified-portfolio.types';

@Injectable()
export class UnifiedPortfolioService {
    public constructor(
        private readonly holdingGroups: HoldingGroupsService,
        private readonly balances: InvestmentBalancesService
    ) {}

    public async read(now: Date = new Date()): Promise<UnifiedPortfolio> {
        const [holdings, balances]: [GroupedHoldingsSnapshot, BalanceRecord[]] = await Promise.all([
            this.holdingGroups.load(now),
            this.balances.listRecords()
        ]);
        return buildUnifiedPortfolio({
            asOf: holdings.asOf,
            usdRate: holdings.usdRate,
            holdings: holdings.holdings,
            balances
        });
    }
}

import { Injectable } from '@nestjs/common';
import { UnifiedPortfolio, UnifiedPortfolioService } from '../../unified-portfolio/services/unified-portfolio.service';
import { buildGroupContribution, missingSplitPlan } from '../domain/group-contribution';
import { GroupContributionPlan, GroupContributionState } from '../domain/group-targets.types';
import { ContributionLogService } from '../services/contribution-log.service';
import { ContributionMetricsService } from '../services/contribution-metrics.service';
import { ContributionTargetLookup, GroupTargetsService } from '../services/group-targets.service';
import { GroupContributionResponse } from '../validation/group-targets.schemas';

function groupsFundedOf(plan: GroupContributionPlan): number {
    if (plan.status !== 'ready') {
        return 0;
    }
    return plan.groups.filter((item: GroupContributionState): boolean => item.amountMinor > 0).length;
}

@Injectable()
export class GroupContributionApplication {
    public constructor(
        private readonly targets: GroupTargetsService,
        private readonly portfolio: UnifiedPortfolioService,
        private readonly logs: ContributionLogService,
        private readonly metrics: ContributionMetricsService
    ) {}

    public async plan(amountMinor: number | null): Promise<GroupContributionResponse> {
        const hasAmount: boolean = amountMinor !== null;
        const lookup: ContributionTargetLookup = await this.targets.readForContribution();
        if (lookup.targets === null) {
            return this.report(missingSplitPlan(lookup.suggestedTargets), hasAmount);
        }
        const portfolio: UnifiedPortfolio = await this.portfolio.read();
        return this.report(buildGroupContribution({ portfolio, targets: lookup.targets, amountMinor }), hasAmount);
    }

    private report(plan: GroupContributionPlan, hasAmount: boolean): GroupContributionPlan {
        this.metrics.groupContribution(plan.status);
        this.logs.groupContributionComputed({
            status: plan.status,
            groupsFunded: groupsFundedOf(plan),
            blockedCount: plan.status === 'uncertain_balances' ? plan.blockedItems.length : 0,
            hasAmount
        });
        return plan;
    }
}

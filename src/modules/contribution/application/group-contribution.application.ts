import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import {
    BalanceBatchWrite,
    BatchBalanceItem,
    InvestmentBalancesService,
    RequestBalanceRecord
} from '../../investment-balances/services/investment-balances.service';
import { UnifiedPortfolio, UnifiedPortfolioService } from '../../unified-portfolio/services/unified-portfolio.service';
import {
    GroupContributionAllocationsMismatchError,
    GroupContributionMissingSplitError,
    GroupContributionPlanChangedError,
    GroupContributionRequestAlreadyUsedError,
    GroupContributionRequestConflictError,
    GroupContributionUncertainBalancesError
} from '../domain/contribution.errors';
import { buildGroupContribution, missingSplitPlan } from '../domain/group-contribution';
import {
    activeBatchUndoOf,
    canonicalAllocationsOf,
    existingMatchesRequest,
    fundedAllocationsOf,
    GroupContributionAllocation,
    sameAllocations,
    sumAllocations
} from '../domain/group-contribution-registration';
import { GroupContributionPlan, GroupContributionState } from '../domain/group-targets.types';
import { ContributionLogService, GroupContributionRegisterResultCode } from '../services/contribution-log.service';
import { ContributionMetricsService } from '../services/contribution-metrics.service';
import { ContributionTargetLookup, GroupTargetsService } from '../services/group-targets.service';
import {
    GroupContributionResponse,
    RegisterGroupContributionBodyDto,
    RegisterGroupContributionResponse
} from '../validation/group-targets.schemas';

function groupsFundedOf(plan: GroupContributionPlan): number {
    if (plan.status !== 'ready') {
        return 0;
    }
    return plan.groups.filter((item: GroupContributionState): boolean => item.amountMinor > 0).length;
}

function batchItemsOf(allocations: readonly GroupContributionAllocation[], valueDate: string | undefined): BatchBalanceItem[] {
    return allocations.map((item: GroupContributionAllocation): BatchBalanceItem => ({
        group: item.group,
        valueMinor: item.amountMinor,
        valueDate
    }));
}

function matchesPlan(plan: GroupContributionPlan, totalBeforeMinor: number, normalized: readonly GroupContributionAllocation[]): boolean {
    return (
        plan.status === 'ready' &&
        plan.totalBeforeMinor === totalBeforeMinor &&
        sameAllocations(fundedAllocationsOf(plan.groups), normalized)
    );
}

@Injectable()
export class GroupContributionApplication {
    public constructor(
        private readonly targets: GroupTargetsService,
        private readonly portfolio: UnifiedPortfolioService,
        private readonly balances: InvestmentBalancesService,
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

    @UsingTransaction()
    public async register(input: RegisterGroupContributionBodyDto): Promise<RegisterGroupContributionResponse> {
        await this.balances.lockWrites();
        const normalized: GroupContributionAllocation[] = canonicalAllocationsOf(input.allocations);
        const existing: RequestBalanceRecord[] = await this.balances.findByRequestId(input.requestId);
        if (existing.length > 0) {
            return this.replayExisting(existing, input, normalized);
        }
        return this.createRegistration(input, normalized);
    }

    private async replayExisting(
        existing: readonly RequestBalanceRecord[],
        input: RegisterGroupContributionBodyDto,
        normalized: readonly GroupContributionAllocation[]
    ): Promise<RegisterGroupContributionResponse> {
        const valueDate: string = input.valueDate ?? (await this.balances.today());
        if (!existingMatchesRequest(existing, input.amountMinor, normalized, valueDate)) {
            this.reportRegister('request_id_conflict', 0);
            throw new GroupContributionRequestConflictError(input.requestId);
        }
        const replay: RegisterGroupContributionResponse | null = activeBatchUndoOf(existing, input.requestId);
        if (replay === null) {
            this.reportRegister('already_used', 0);
            throw new GroupContributionRequestAlreadyUsedError(input.requestId);
        }
        this.reportRegister('replayed', existing.length);
        return replay;
    }

    private async createRegistration(
        input: RegisterGroupContributionBodyDto,
        normalized: readonly GroupContributionAllocation[]
    ): Promise<RegisterGroupContributionResponse> {
        if (sumAllocations(normalized) !== input.amountMinor) {
            this.reportRegister('allocations_mismatch', 0);
            throw new GroupContributionAllocationsMismatchError();
        }
        await this.requireMatchingPlan(input.amountMinor, input.totalBeforeMinor, normalized);
        const batch: BalanceBatchWrite = await this.balances.addBatch(
            batchItemsOf(normalized, input.valueDate),
            'contribution',
            input.requestId
        );
        this.reportRegister('registered', batch.balances.length);
        return batch.undo;
    }

    private async requireMatchingPlan(
        amountMinor: number,
        totalBeforeMinor: number,
        normalized: readonly GroupContributionAllocation[]
    ): Promise<void> {
        const lookup: ContributionTargetLookup = await this.targets.readForContribution();
        if (lookup.targets === null) {
            this.reportRegister('missing_split', 0);
            throw new GroupContributionMissingSplitError();
        }
        const portfolio: UnifiedPortfolio = await this.portfolio.read();
        const plan: GroupContributionPlan = buildGroupContribution({ portfolio, targets: lookup.targets, amountMinor });
        if (plan.status === 'uncertain_balances') {
            this.reportRegister('uncertain_balances', 0);
            throw new GroupContributionUncertainBalancesError(plan.blockedItems.length);
        }
        if (!matchesPlan(plan, totalBeforeMinor, normalized)) {
            this.reportRegister('plan_changed', 0);
            throw new GroupContributionPlanChangedError();
        }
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

    private reportRegister(result: GroupContributionRegisterResultCode, groupsFunded: number): void {
        this.metrics.groupContributionRegister(result);
        this.logs.groupContributionRegistered({ result, groupsFunded });
    }
}

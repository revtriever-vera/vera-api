import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import {
    BalanceBatchWrite,
    BalanceUndoResult,
    BatchBalanceItem,
    InvestmentBalance,
    InvestmentBalancesService
} from '../../investment-balances/services/investment-balances.service';
import { UnifiedPortfolio, UnifiedPortfolioService } from '../../unified-portfolio/services/unified-portfolio.service';
import {
    GroupContributionAllocationsMismatchError,
    GroupContributionMissingSplitError,
    GroupContributionPlanChangedError,
    GroupContributionRequestAlreadyUndoneError,
    GroupContributionRequestConflictError,
    GroupContributionUncertainBalancesError
} from '../domain/contribution.errors';
import { buildGroupContribution, missingSplitPlan } from '../domain/group-contribution';
import {
    canonicalAllocationsOf,
    fundedAllocationsOf,
    registrationMatchesRequest,
    registrationResponseOf,
    sameAllocations,
    sameIdSet,
    sumAllocations
} from '../domain/group-contribution-registration';
import {
    GroupContributionAllocation,
    GroupContributionRegistration,
    RegisteredGroupContributionAllocation
} from '../domain/group-contribution-registration.types';
import { GroupContributionRegistrationsDomain } from '../domain/group-contribution-registrations.domain';
import { GroupContributionPlan, GroupContributionState, ReadyGroupContributionPlan } from '../domain/group-targets.types';
import { ContributionLogService, GroupContributionRegisterResultCode } from '../services/contribution-log.service';
import { ContributionMetricsService, GroupContributionUndoOutcome } from '../services/contribution-metrics.service';
import { ContributionTargetLookup, GroupTargetsService } from '../services/group-targets.service';
import {
    RegisterGroupContributionBodyDto,
    RegisterGroupContributionResponse,
    UndoGroupContributionBodyDto,
    UndoGroupContributionResponse
} from '../validation/group-contribution-register.schemas';
import { GroupContributionResponse } from '../validation/group-targets.schemas';

function groupsFundedOf(plan: GroupContributionPlan): number {
    if (plan.status !== 'ready') {
        return 0;
    }
    return plan.groups.filter((item: GroupContributionState): boolean => item.amountMinor > 0).length;
}

function undoOutcomeOf(result: BalanceUndoResult): GroupContributionUndoOutcome {
    if (result.revertedIds.length > 0 && result.skippedIds.length > 0) {
        return 'partial';
    }
    if (result.revertedIds.length > 0) {
        return 'reverted';
    }
    return result.skippedIds.length > 0 ? 'skipped' : 'noop';
}

function batchItemsOf(allocations: readonly GroupContributionAllocation[], valueDate: string | undefined): BatchBalanceItem[] {
    return allocations.map(
        (item: GroupContributionAllocation): BatchBalanceItem => ({
            group: item.group,
            valueMinor: item.amountMinor,
            valueDate
        })
    );
}

function registeredAllocationsOf(balances: readonly InvestmentBalance[]): RegisteredGroupContributionAllocation[] {
    return balances.map(
        (balance: InvestmentBalance): RegisteredGroupContributionAllocation => ({
            group: balance.group,
            amountMinor: balance.valueMinor,
            balanceId: balance.id
        })
    );
}

function balanceIdsOf(registration: GroupContributionRegistration): string[] {
    return registration.allocations.map((item: RegisteredGroupContributionAllocation): string => item.balanceId);
}

@Injectable()
export class GroupContributionApplication {
    public constructor(
        private readonly targets: GroupTargetsService,
        private readonly portfolio: UnifiedPortfolioService,
        private readonly balances: InvestmentBalancesService,
        private readonly registrations: GroupContributionRegistrationsDomain,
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
        await this.registrations.lockWrites();
        await this.balances.lockWrites();
        const normalized: GroupContributionAllocation[] = canonicalAllocationsOf(input.allocations);
        const existing: GroupContributionRegistration | null = await this.registrations.findByRequestId(input.requestId);
        if (existing !== null) {
            return this.replayExisting(existing, input, normalized);
        }
        return this.createRegistration(input, normalized);
    }

    @UsingTransaction()
    public async undo(input: UndoGroupContributionBodyDto): Promise<UndoGroupContributionResponse> {
        await this.registrations.lockWrites();
        const registration: GroupContributionRegistration | null = await this.registrations.findByChangeId(input.changeId);
        if (registration === null || !sameIdSet(balanceIdsOf(registration), input.balanceIds)) {
            return this.reportUndo({ revertedIds: [], skippedIds: [...input.balanceIds] });
        }
        if (registration.undoneAt !== null) {
            return this.reportUndo({ revertedIds: [], skippedIds: [] });
        }
        const result: BalanceUndoResult = await this.balances.undoBatch(input);
        if (result.revertedIds.length > 0 || result.skippedIds.length === 0) {
            await this.registrations.markUndone(registration.id);
        }
        return this.reportUndo(result);
    }

    private async replayExisting(
        existing: GroupContributionRegistration,
        input: RegisterGroupContributionBodyDto,
        normalized: readonly GroupContributionAllocation[]
    ): Promise<RegisterGroupContributionResponse> {
        if (!registrationMatchesRequest(existing, input.amountMinor, normalized, input.valueDate ?? null)) {
            this.reportRegister('request_id_conflict', 0);
            throw new GroupContributionRequestConflictError(input.requestId);
        }
        if (existing.undoneAt !== null || (await this.balances.wasChangeUndone(existing.changeId))) {
            this.reportRegister('already_undone', 0);
            throw new GroupContributionRequestAlreadyUndoneError(input.requestId);
        }
        this.reportRegister('replayed', existing.allocations.length);
        return registrationResponseOf(existing);
    }

    private async createRegistration(
        input: RegisterGroupContributionBodyDto,
        normalized: readonly GroupContributionAllocation[]
    ): Promise<RegisterGroupContributionResponse> {
        if (sumAllocations(normalized) !== input.amountMinor) {
            this.reportRegister('allocations_mismatch', 0);
            throw new GroupContributionAllocationsMismatchError();
        }
        const plan: ReadyGroupContributionPlan = await this.requireMatchingPlan(input.amountMinor, normalized);
        return this.persistRegistration(input, plan, normalized);
    }

    private async requireMatchingPlan(
        amountMinor: number,
        normalized: readonly GroupContributionAllocation[]
    ): Promise<ReadyGroupContributionPlan> {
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
        if (plan.status !== 'ready' || !sameAllocations(fundedAllocationsOf(plan.groups), normalized)) {
            this.reportRegister('plan_changed', 0);
            throw new GroupContributionPlanChangedError();
        }
        return plan;
    }

    private async persistRegistration(
        input: RegisterGroupContributionBodyDto,
        plan: ReadyGroupContributionPlan,
        normalized: readonly GroupContributionAllocation[]
    ): Promise<RegisterGroupContributionResponse> {
        const batch: BalanceBatchWrite = await this.balances.addBatch(batchItemsOf(normalized, input.valueDate), 'contribution');
        const allocations: RegisteredGroupContributionAllocation[] = registeredAllocationsOf(batch.balances);
        const saved: GroupContributionRegistration = await this.registrations.record({
            requestId: input.requestId,
            changeId: batch.undo.changeId,
            amountMinor: input.amountMinor,
            valueDate: batch.balances[0]?.valueDate ?? '',
            requestedValueDate: input.valueDate ?? null,
            totalBeforeMinor: plan.totalBeforeMinor,
            totalAfterMinor: plan.totalAfterMinor,
            allocations
        });
        this.reportRegister('registered', allocations.length);
        return registrationResponseOf(saved);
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

    private reportUndo(result: BalanceUndoResult): UndoGroupContributionResponse {
        this.metrics.groupContributionUndo(undoOutcomeOf(result));
        this.logs.groupContributionUndone({ revertedCount: result.revertedIds.length, skippedCount: result.skippedIds.length });
        return result;
    }
}

import { AppError } from '../../../shared/errors/app.error';

export class ContributionTargetsNotSetError extends AppError {
    public constructor() {
        super({
            code: 'contribution.targets_not_set',
            status: 422,
            detail: 'The class targets are all zero, so there is nothing to approach with a contribution.'
        });
    }
}

export class ContributionValuesUnknownError extends AppError {
    public constructor() {
        super({
            code: 'contribution.values_unknown',
            status: 422,
            detail: 'Every class with a target has a holding without quote or exchange rate, so no class can be compared with its target.'
        });
    }
}

export class GroupTargetsMustSum100Error extends AppError {
    public constructor(sumBps: number) {
        super({
            code: 'contribution.group_targets_must_sum_100',
            status: 422,
            detail: 'The group targets must sum to exactly 100% (10000 basis points).',
            meta: { sumBps }
        });
    }
}

export class GroupContributionMissingSplitError extends AppError {
    public constructor() {
        super({
            code: 'contribution.missing_split',
            status: 422,
            detail: 'Save a group target split before registering a contribution.'
        });
    }
}

export class GroupContributionUncertainBalancesError extends AppError {
    public constructor(blockedCount: number) {
        super({
            code: 'contribution.uncertain_balances',
            status: 422,
            detail: 'Confirm uncertain balances and missing market data before registering a contribution.',
            meta: { blockedCount }
        });
    }
}

export class GroupContributionAllocationsMismatchError extends AppError {
    public constructor() {
        super({
            code: 'contribution.allocations_amount_mismatch',
            status: 422,
            detail: 'The per-group contribution amounts must sum to the informed total contribution amount.'
        });
    }
}

export class GroupContributionPlanChangedError extends AppError {
    public constructor() {
        super({
            code: 'contribution.plan_changed',
            status: 409,
            detail: 'The portfolio or group split changed since this contribution plan was calculated. Recalculate before registering.'
        });
    }
}

export class GroupContributionRequestConflictError extends AppError {
    public constructor(requestId: string) {
        super({
            code: 'contribution.request_id_conflict',
            status: 409,
            detail: 'This requestId was already used for a different contribution payload.',
            meta: { requestId }
        });
    }
}

export class GroupContributionRequestAlreadyUsedError extends AppError {
    public constructor(requestId: string) {
        super({
            code: 'contribution.request_already_used',
            status: 409,
            detail: 'This requestId was already used for a contribution that has since been undone or superseded. Use a new requestId.',
            meta: { requestId }
        });
    }
}

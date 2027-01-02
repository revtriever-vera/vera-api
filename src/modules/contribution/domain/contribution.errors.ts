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

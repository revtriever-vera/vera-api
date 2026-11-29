import { AppError } from '../../../shared/errors/app.error';
import { MAX_MONTHLY_CONTRIBUTION_MINOR } from './sustain-projection.types';

export class InvalidContributionError extends AppError {
    public constructor(value: number) {
        super({
            code: 'sustain.invalid_contribution',
            status: 422,
            detail: 'The monthly contribution must be between 0 and 100000000 minor units.',
            meta: { value, max: MAX_MONTHLY_CONTRIBUTION_MINOR }
        });
    }
}

export function assertContribution(value: number): number {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_MONTHLY_CONTRIBUTION_MINOR) {
        throw new InvalidContributionError(value);
    }
    return value;
}

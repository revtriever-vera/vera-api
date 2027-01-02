import { AppError } from '../../../shared/errors/app.error';
import { BalanceGroup, ReplacedKind } from './investment-balances.types';

export class InvestmentBalanceNotFoundError extends AppError {
    public constructor() {
        super({ code: 'investment_balances.not_found', status: 404, detail: 'The investment balance does not exist in this account.' });
    }
}

export class InvestmentBalanceDateInFutureError extends AppError {
    public constructor(valueDate: string) {
        super({
            code: 'investment_balances.date_in_future',
            status: 422,
            detail: 'The balance date cannot be after today in the time zone of the company.',
            meta: { valueDate }
        });
    }
}

export class InvestmentBalanceGroupRequiredError extends AppError {
    public constructor() {
        super({
            code: 'investment_balances.group_required',
            status: 400,
            detail: 'An investment group is required when the balance does not replace an existing holding.'
        });
    }
}

export class InvestmentBalanceTargetNotFoundError extends AppError {
    public constructor(kind: ReplacedKind, id: string) {
        super({
            code: 'investment_balances.target_not_found',
            status: 404,
            detail: 'The position or fixed income title to replace does not exist in this account.',
            meta: { kind, id }
        });
    }
}

export class InvestmentBalanceTargetGroupMismatchError extends AppError {
    public constructor(group: BalanceGroup, targetGroup: BalanceGroup) {
        super({
            code: 'investment_balances.target_group_mismatch',
            status: 422,
            detail: 'The informed group does not match the group of the replaced position or fixed income title.',
            meta: { group, targetGroup }
        });
    }
}

export class InvestmentBalanceGroupTotalActiveError extends AppError {
    public constructor(group: BalanceGroup) {
        super({
            code: 'investment_balances.group_total_active',
            status: 422,
            detail: 'Remove the active group total before replacing an individual holding in this group.',
            meta: { group }
        });
    }
}

export class InvestmentBalanceEmptyBatchError extends AppError {
    public constructor() {
        super({
            code: 'investment_balances.empty_batch',
            status: 400,
            detail: 'A batch write must contain at least one investment balance.'
        });
    }
}

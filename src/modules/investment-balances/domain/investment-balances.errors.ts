import { AppError } from '../../../shared/errors/app.error';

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

import { AppError } from '../../../shared/errors/app.error';

export class InvestmentBalanceNotFoundError extends AppError {
    public constructor() {
        super({ code: 'investment_balances.not_found', status: 404, detail: 'The investment balance does not exist in this account.' });
    }
}

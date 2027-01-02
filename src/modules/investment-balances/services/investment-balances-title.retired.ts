import { Injectable } from '@nestjs/common';
import { FixedIncomeTitleRetiredPort } from '../../fixed-income/services/fixed-income-title-retired.port';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';

@Injectable()
export class InvestmentBalancesTitleRetired extends FixedIncomeTitleRetiredPort {
    public constructor(private readonly balances: InvestmentBalancesDomain) {
        super();
    }

    public async onTitleRetired(titleId: string): Promise<void> {
        await this.balances.retireReplacement('fixed_income', titleId);
    }
}

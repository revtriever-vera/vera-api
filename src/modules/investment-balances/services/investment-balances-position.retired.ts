import { Injectable } from '@nestjs/common';
import { PositionRetiredPort } from '../../positions/services/position-retired.port';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';

@Injectable()
export class InvestmentBalancesPositionRetired extends PositionRetiredPort {
    public constructor(private readonly balances: InvestmentBalancesDomain) {
        super();
    }

    public async onPositionRetired(positionId: string): Promise<void> {
        await this.balances.retireReplacement('position', positionId);
    }
}

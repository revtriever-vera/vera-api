import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';

@Injectable()
export class InvestmentBalancesAccountPresence extends AccountDataPresencePort {
    public readonly area: string = 'investment_balances';

    public constructor(private readonly balances: InvestmentBalancesDomain) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return this.balances.hasAny();
    }
}

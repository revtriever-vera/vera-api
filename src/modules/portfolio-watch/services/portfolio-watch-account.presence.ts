import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';

export const PORTFOLIO_WATCH_PRESENCE_AREA: string = 'portfolio_watch';

@Injectable()
export class PortfolioWatchAccountPresence extends AccountDataPresencePort {
    public readonly area: string = PORTFOLIO_WATCH_PRESENCE_AREA;

    public constructor(private readonly ledger: PortfolioIncomeLedgerDomain) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return this.ledger.hasAny();
    }
}

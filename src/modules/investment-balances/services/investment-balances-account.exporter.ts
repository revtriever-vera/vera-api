import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { InvestmentBalancesDomain, PendingBalanceChange } from '../domain/investment-balances.domain';
import { InvestmentBalance } from '../validation/investment-balances.schemas';

export interface InvestmentBalancesExport {
    readonly balances: InvestmentBalance[];
    readonly pendingChange: PendingBalanceChange | null;
}

@Injectable()
export class InvestmentBalancesAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'investment-balances';

    public constructor(private readonly balances: InvestmentBalancesDomain) {
        super();
    }

    @AsCompany()
    public async exportAll(_companyId: string): Promise<InvestmentBalancesExport> {
        return { balances: await this.balances.list(), pendingChange: await this.balances.pendingChange() };
    }
}

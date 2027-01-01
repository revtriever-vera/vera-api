import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { InvestmentImportDomain } from '../domain/investment-import.domain';
import { InvestmentOperationDomain } from '../domain/investment-operation.domain';
import { ManualPriceDomain } from '../domain/manual-price.domain';
import { PositionDomain } from '../domain/position.domain';

export const POSITIONS_PRESENCE_AREA: string = 'positions';

@Injectable()
export class PositionsAccountPresence extends AccountDataPresencePort {
    public readonly area: string = POSITIONS_PRESENCE_AREA;

    public constructor(
        private readonly operations: InvestmentOperationDomain,
        private readonly positions: PositionDomain,
        private readonly imports: InvestmentImportDomain,
        private readonly manualPrices: ManualPriceDomain
    ) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        if (await this.operations.hasAny()) {
            return true;
        }
        if (await this.positions.hasReal()) {
            return true;
        }
        if (await this.imports.hasCompleted()) {
            return true;
        }
        return this.manualPrices.hasAny();
    }
}

import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { BankConnectionDomain } from '../domain/bank-connection.domain';

export const BANK_CONNECTIONS_PRESENCE_AREA: string = 'bank_connections';

@Injectable()
export class BankConnectionsAccountPresence extends AccountDataPresencePort {
    public readonly area: string = BANK_CONNECTIONS_PRESENCE_AREA;

    public constructor(private readonly connections: BankConnectionDomain) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return this.connections.hasAny();
    }
}

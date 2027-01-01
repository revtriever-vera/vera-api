import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';

export const NET_WORTH_PRESENCE_AREA: string = 'net_worth';

@Injectable()
export class NetWorthAccountPresence extends AccountDataPresencePort {
    public readonly area: string = NET_WORTH_PRESENCE_AREA;

    public constructor(private readonly items: NetWorthItemDomain) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return this.items.hasAny();
    }
}

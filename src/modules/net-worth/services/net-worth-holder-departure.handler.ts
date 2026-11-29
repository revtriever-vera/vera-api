import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { MemberDeparturePort } from '../../identity/services/member-departure.port';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';

@Injectable()
export class NetWorthHolderDepartureHandler extends MemberDeparturePort {
    public readonly area: string = 'net-worth-holder';

    public constructor(private readonly items: NetWorthItemDomain) {
        super();
    }

    @UsingTransaction()
    public async onMemberRemoved(userId: string): Promise<void> {
        await this.items.releaseHolder(userId);
    }
}

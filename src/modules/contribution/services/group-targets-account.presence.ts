import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { GroupTargetsDomain } from '../domain/group-targets.domain';

@Injectable()
export class GroupTargetsAccountPresence extends AccountDataPresencePort {
    public readonly area: string = 'portfolio_group_targets';

    public constructor(private readonly targets: GroupTargetsDomain) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return this.targets.hasCurrent();
    }
}

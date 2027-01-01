import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { GoalDomain } from '../domain/goal.domain';

export const GOALS_PRESENCE_AREA: string = 'goals';

@Injectable()
export class GoalsAccountPresence extends AccountDataPresencePort {
    public readonly area: string = GOALS_PRESENCE_AREA;

    public constructor(private readonly goals: GoalDomain) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return this.goals.hasReal();
    }
}

import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { OnboardingPendingFactPort, PENDING_FACTS, PendingFact } from '../../onboarding/services/onboarding-pending-fact.port';
import { PositionDomain } from '../domain/position.domain';

@Injectable()
export class PositionsAssetsFact extends OnboardingPendingFactPort {
    public readonly fact: PendingFact = PENDING_FACTS.assets;

    public constructor(private readonly positions: PositionDomain) {
        super();
    }

    @AsCompany()
    public async count(_companyId: string): Promise<number> {
        return this.positions.countReal();
    }
}

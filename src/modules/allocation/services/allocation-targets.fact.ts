import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { OnboardingPendingFactPort, PENDING_FACTS, PendingFact } from '../../onboarding/services/onboarding-pending-fact.port';
import { AssetClassDomain } from '../domain/asset-class.domain';

@Injectable()
export class AllocationTargetsFact extends OnboardingPendingFactPort {
    public readonly fact: PendingFact = PENDING_FACTS.targets;

    public constructor(private readonly classes: AssetClassDomain) {
        super();
    }

    @AsCompany()
    public async count(_companyId: string): Promise<number> {
        return this.classes.countEdited();
    }
}

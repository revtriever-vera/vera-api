import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { OnboardingPendingFactPort, PENDING_FACTS, PendingFact } from '../../onboarding/services/onboarding-pending-fact.port';
import { PortfolioSettingsRow } from '../domain/allocation.types';
import { PortfolioSettingsDomain } from '../domain/portfolio-settings.domain';

@Injectable()
export class AllocationTargetsFact extends OnboardingPendingFactPort {
    public readonly fact: PendingFact = PENDING_FACTS.targets;

    public constructor(private readonly settings: PortfolioSettingsDomain) {
        super();
    }

    @AsCompany()
    public async count(_companyId: string): Promise<number> {
        const current: PortfolioSettingsRow | null = await this.settings.current();
        return (current?.targetsDefinedAt ?? null) === null ? 0 : 1;
    }
}

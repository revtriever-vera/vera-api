import { Injectable } from '@nestjs/common';
import { MonthlyContributionService } from '../../allocation/services/monthly-contribution.service';
import { assertContribution } from '../domain/sustain.errors';
import { SustainLogService } from '../services/sustain-log.service';
import { SustainSettings } from '../validation/sustain-projection.schemas';

@Injectable()
export class SustainSettingsApplication {
    public constructor(
        private readonly contributions: MonthlyContributionService,
        private readonly logs: SustainLogService
    ) {}

    public async update(monthlyContributionMinor: number | null): Promise<SustainSettings> {
        const value: number | null = monthlyContributionMinor === null ? null : assertContribution(monthlyContributionMinor);
        const saved: number | null = await this.contributions.save(value);
        this.logs.contributionSaved(saved === null);
        return { monthlyContributionMinor: saved };
    }
}

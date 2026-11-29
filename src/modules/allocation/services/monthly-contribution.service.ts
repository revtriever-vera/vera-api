import { Injectable } from '@nestjs/common';
import { PortfolioSettingsRow } from '../domain/allocation.types';
import { PortfolioSettingsDomain } from '../domain/portfolio-settings.domain';

function contributionOf(row: PortfolioSettingsRow | null): number | null {
    const stored: string | null = row?.monthlyContributionMinor ?? null;
    return stored === null ? null : Number(stored);
}

@Injectable()
export class MonthlyContributionService {
    public constructor(private readonly settings: PortfolioSettingsDomain) {}

    public async informed(): Promise<number | null> {
        return contributionOf(await this.settings.current());
    }

    public async save(monthlyContributionMinor: number | null): Promise<number | null> {
        return contributionOf(await this.settings.setMonthlyContribution(monthlyContributionMinor));
    }
}

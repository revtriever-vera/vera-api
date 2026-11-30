import { Injectable } from '@nestjs/common';
import { SustainCoverageMonthsRepository } from '../repositories/sustain-coverage-months.repository';
import { SustainCoverageMonth } from './sustain-milestone.types';

@Injectable()
export class SustainCoverageMonthDomain {
    public constructor(private readonly months: SustainCoverageMonthsRepository) {}

    /** Guarda a cobertura do mês na primeira vez e devolve a guardada: uma nova tentativa lê o mesmo número. */
    public async record(month: string, coverageBps: number): Promise<number> {
        await this.months.recordOnce(month, coverageBps);
        return (await this.months.ofMonth(month))?.coverageBps ?? coverageBps;
    }

    public async lastMilestoneBps(): Promise<number | null> {
        const rows: SustainCoverageMonth[] = await this.months.notified();
        const milestones: number[] = rows.flatMap((row: SustainCoverageMonth): number[] =>
            row.milestoneBps === null ? [] : [row.milestoneBps]
        );
        return milestones.length === 0 ? null : Math.max(...milestones);
    }

    public async markMilestone(month: string, milestoneBps: number): Promise<void> {
        await this.months.markMilestone(month, milestoneBps);
    }

    public async coverageByMonth(months: readonly string[]): Promise<Map<string, number>> {
        const rows: SustainCoverageMonth[] = await this.months.ofMonths(months);
        return new Map(rows.map((row: SustainCoverageMonth): [string, number] => [row.month, row.coverageBps]));
    }
}

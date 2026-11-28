import { Injectable } from '@nestjs/common';
import { MonthlyContributionService } from '../../allocation/services/monthly-contribution.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { InvestmentOperationsReaderService, OperationRecord } from '../../positions/services/investment-operations-reader.service';
import { CategoryReaderService } from '../../spending-categories/services/category-reader.service';
import { MonthlyCategoryNet, TransactionAggregatesService } from '../../transactions/services/transaction-aggregates.service';
import {
    chooseContribution,
    detectContribution,
    firstDayOf,
    lastDayOf,
    operationsCandidate,
    operationsWindow,
    spendingTransfersCandidate
} from '../domain/contribution-sources';
import { composeProjection } from '../domain/sustain-projection';
import { ContributionCandidate, DetectedContribution, SustainProjection } from '../domain/sustain-projection.types';
import { Sustain, SUSTAIN_STATES } from '../domain/sustain.types';

export type { SustainProjection };

const INVESTMENTS_CATEGORY_KEY: string = 'investments';

interface CategoryKey {
    readonly id: string;
    readonly systemKey: string | null;
}

@Injectable()
export class SustainProjectionService {
    public constructor(
        private readonly timezones: CompanyTimezoneService,
        private readonly contributions: MonthlyContributionService,
        private readonly operations: InvestmentOperationsReaderService,
        private readonly aggregates: TransactionAggregatesService,
        private readonly categories: CategoryReaderService
    ) {}

    public async project(sustain: Sustain, simulatedMinor: number | null, now: Date = new Date()): Promise<SustainProjection> {
        const [today, informed]: [string, number | null] = await Promise.all([
            this.timezones.todayInCompany(now),
            this.contributions.informed()
        ]);
        const startMonth: string = today.slice(0, 7);
        if (sustain.state !== SUSTAIN_STATES.ready) {
            return composeProjection({ sustain, startMonth, contribution: null, detected: null, informedMonthlyMinor: informed });
        }
        const detected: DetectedContribution = await this.detect(sustain, startMonth);
        return composeProjection({
            sustain,
            startMonth,
            contribution: chooseContribution(simulatedMinor, informed, detected),
            detected,
            informedMonthlyMinor: informed
        });
    }

    private async detect(sustain: Sustain, currentMonth: string): Promise<DetectedContribution> {
        const [operations, transfers]: [ContributionCandidate | null, ContributionCandidate | null] = await Promise.all([
            this.fromOperations(currentMonth),
            this.fromSpendingTransfers(sustain.spending?.months ?? [])
        ]);
        return detectContribution(operations, transfers);
    }

    private async fromOperations(currentMonth: string): Promise<ContributionCandidate | null> {
        const firstTradeDate: string | null = await this.operations.firstTradeDate();
        if (firstTradeDate === null) {
            return null;
        }
        const perMonth: OperationRecord[][] = await Promise.all(
            operationsWindow(currentMonth).map(
                (month: string): Promise<OperationRecord[]> => this.operations.tradedBetween(firstDayOf(month), lastDayOf(month))
            )
        );
        return operationsCandidate(perMonth.flat(), firstTradeDate.slice(0, 7), currentMonth);
    }

    private async fromSpendingTransfers(months: readonly string[]): Promise<ContributionCandidate | null> {
        const first: string | undefined = months[0];
        const last: string | undefined = months.at(-1);
        if (first === undefined || last === undefined) {
            return null;
        }
        const [nets, categories]: [readonly MonthlyCategoryNet[], readonly CategoryKey[]] = await Promise.all([
            this.aggregates.monthlyNetByCategory({ fromMonth: first, toMonth: last }),
            this.categories.listForCompany()
        ]);
        const investments: CategoryKey | undefined = categories.find(
            (category: CategoryKey): boolean => category.systemKey === INVESTMENTS_CATEGORY_KEY
        );
        return spendingTransfersCandidate(nets, investments?.id ?? null, months);
    }
}

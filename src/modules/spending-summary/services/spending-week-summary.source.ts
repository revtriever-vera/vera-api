import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { SummaryLine, SummaryModule, SummaryRequest, WeeklySummarySourcePort } from '../../notices/services/weekly-summary-source.port';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { TransactionAggregatesService } from '../../transactions/services/transaction-aggregates.service';
import { TransactionReaderService } from '../../transactions/services/transaction-reader.service';
import { addMonths, monthOfDate } from '../domain/month';
import { AVERAGE_WINDOW_MONTHS, CategoryInfo, FIRST_SUPPORTED_MONTH } from '../domain/spending-summary.types';
import { weekOutlierLine, weekSpentLine } from '../domain/week-spending-lines';
import { WeekSpending, weekSpendingOf } from '../domain/week-spending';

const SUMMARY_ORDER: number = 21;
const WEEK_DAYS: number = 7;
const FRESH_DAYS: number = 2;

function shift(date: string, days: number): string {
    return DateUtil.onlyDateString(DateUtil.addDays(new Date(`${date}T00:00:00Z`), days));
}

function infoOf(category: SpendingCategory): CategoryInfo {
    return {
        id: category.id,
        systemKey: category.systemKey,
        name: category.name,
        icon: category.icon,
        kind: category.kind,
        flexibility: category.flexibility,
        position: category.position
    };
}

/**
 * Os gastos da semana fechada (segunda a domingo antes do resumo) contra a média por semana, e a categoria que mais fugiu. Só com
 * extrato em dia: sem transação real com data de sexta a domingo da semana fechada, nenhuma das duas linhas sai.
 */
@Injectable()
export class SpendingWeekSummarySource extends WeeklySummarySourcePort {
    public readonly module: SummaryModule = 'spending';
    public readonly order: number = SUMMARY_ORDER;

    public constructor(
        private readonly aggregates: TransactionAggregatesService,
        private readonly transactions: TransactionReaderService,
        private readonly categories: CategoryReaderService
    ) {
        super();
    }

    public async companyIdsWithData(): Promise<readonly string[]> {
        return this.transactions.companyIdsWithRealAcrossTenants();
    }

    public async linesFor(request: SummaryRequest): Promise<SummaryLine[]> {
        const sunday: string = shift(request.date, -1);
        const latest: string | null = await this.aggregates.latestRealDateUntil(sunday);
        if (latest === null || latest < shift(sunday, -FRESH_DAYS)) {
            return [];
        }
        const categories: readonly SpendingCategory[] = await this.categories.listForCompany();
        const spending: WeekSpending = await this.weekOf(request.date, sunday, categories);
        const lines: (SummaryLine | null)[] = [
            weekSpentLine(spending.spentMinor, spending.weeklyAverageMinor, request.locale),
            this.outlierLine(spending, request)
        ];
        return lines.filter((line: SummaryLine | null): line is SummaryLine => line !== null);
    }

    private async weekOf(monday: string, sunday: string, categories: readonly SpendingCategory[]): Promise<WeekSpending> {
        const currentMonth: string = monthOfDate(monday);
        const [week, months, monthsWithData] = await Promise.all([
            this.aggregates.realNetByCategoryBetween({ fromDate: shift(monday, -WEEK_DAYS), toDate: sunday }),
            this.aggregates.monthlyNetByCategory({
                fromMonth: addMonths(currentMonth, -AVERAGE_WINDOW_MONTHS),
                toMonth: addMonths(currentMonth, -1)
            }),
            this.aggregates.monthsWithData({ fromMonth: FIRST_SUPPORTED_MONTH, toMonth: currentMonth })
        ]);
        return weekSpendingOf({ currentMonth, week, months, monthsWithData, categories: categories.map(infoOf) });
    }

    private outlierLine(spending: WeekSpending, request: SummaryRequest): SummaryLine | null {
        const outlier: WeekSpending['outlier'] = spending.outlier;
        const name: string | null = outlier === null ? null : this.categories.displayName(outlier.category, request.locale);
        if (outlier === null || name === null) {
            return null;
        }
        return weekOutlierLine(name, outlier.spentMinor, outlier.usualMinor, request.locale);
    }
}

import { Injectable } from '@nestjs/common';
import { AppLocale } from '../../../shared/i18n/locale';
import { GoalsReaderService, GoalView } from '../../goals/services/goals-reader.service';
import { CategoryDisplayNameService } from '../../spending-categories/services/category-display-name.service';
import { CutsResult, SpendingCutsService } from '../../spending-cuts/services/spending-cuts.service';
import { MonthlySummary, SpendingSummaryService, SummaryCategoryRow } from '../../spending-summary/services/spending-summary.service';
import { CategoryFact, CutsFacts, GoalFact, SpendingFacts } from '../domain/study-situation.types';

export interface SpendingReading {
    readonly spending: SpendingFacts;
    readonly cuts: CutsFacts;
}

@Injectable()
export class StudySpendingFactsService {
    public constructor(
        private readonly summaries: SpendingSummaryService,
        private readonly cuts: SpendingCutsService,
        private readonly goals: GoalsReaderService,
        private readonly categoryNames: CategoryDisplayNameService
    ) {}

    public async spending(locale: AppLocale): Promise<SpendingReading | null> {
        const summary: MonthlySummary = await this.summaries.build(null);
        if (!summary.hasData) {
            return null;
        }
        const result: CutsResult = this.cuts.compute(summary, undefined);
        return {
            spending: { averageMonths: summary.averageMonths, categories: this.categoriesOf(summary.categories, locale) },
            cuts: { status: result.status, goalBps: result.goal.bps }
        };
    }

    public async goalFacts(): Promise<GoalFact[]> {
        const views: readonly GoalView[] = await this.goals.overview();
        return views.map((view: GoalView): GoalFact => ({ name: view.name, status: view.status }));
    }

    private categoriesOf(rows: readonly SummaryCategoryRow[], locale: AppLocale): CategoryFact[] {
        return rows.flatMap((row: SummaryCategoryRow): CategoryFact[] => {
            const name: string | null = this.categoryNames.nameOf(row.systemKey, row.name, locale);
            return name === null ? [] : [{ name, spentMinor: row.spentMinor, averageMinor: row.averageMinor, deltaBps: row.deltaBps }];
        });
    }
}

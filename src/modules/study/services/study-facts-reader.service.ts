import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { FgcGroupFact, GoalFact, IssuerFact, StudyFacts } from '../domain/study-situation.types';
import { StudyModules } from '../domain/study.types';
import { StudyLogService } from './study-log.service';
import {
    maturityFactsOf,
    MaturityItem,
    portfolioFactsOf,
    PortfolioSnapshot,
    StudyPortfolioFactsService
} from './study-portfolio-facts.service';
import { SpendingReading, StudySpendingFactsService } from './study-spending-facts.service';

export type StudyFactSource = 'portfolio' | 'concentration' | 'fgc' | 'maturities' | 'spending' | 'goals';

type Readings = [
    PortfolioSnapshot | null,
    IssuerFact[] | null,
    FgcGroupFact[] | null,
    MaturityItem[] | null,
    SpendingReading | null,
    GoalFact[] | null
];

@Injectable()
export class StudyFactsReaderService {
    public constructor(
        private readonly portfolio: StudyPortfolioFactsService,
        private readonly spending: StudySpendingFactsService,
        private readonly context: AppContext,
        private readonly logs: StudyLogService
    ) {}

    public async read(modules: StudyModules): Promise<StudyFacts> {
        const [snapshot, issuers, fgcGroups, maturities, spending, goals]: Readings = await this.readAll(modules);
        return {
            portfolio: snapshot === null ? null : portfolioFactsOf(snapshot),
            issuers,
            fgcGroups,
            maturities: maturities === null ? null : maturityFactsOf(maturities, snapshot),
            spending: spending?.spending ?? null,
            cuts: spending?.cuts ?? null,
            goals
        };
    }

    private async readAll(modules: StudyModules): Promise<Readings> {
        const locale: AppLocale = this.context.get().locale;
        return Promise.all([
            this.guard('portfolio', modules.portfolio, async () => this.portfolio.snapshot()),
            this.guard('concentration', modules.portfolio, async () => this.portfolio.issuers()),
            this.guard('fgc', modules.portfolio, async () => this.portfolio.fgcGroups()),
            this.guard('maturities', modules.portfolio, async () => this.portfolio.maturityItems()),
            this.guard('spending', modules.spending, async () => this.spending.spending(locale)),
            this.guard('goals', modules.portfolio || modules.spending, async () => this.spending.goalFacts())
        ]);
    }

    private async guard<T>(source: StudyFactSource, enabled: boolean, read: () => Promise<T | null>): Promise<T | null> {
        if (!enabled) {
            return null;
        }
        try {
            return await read();
        } catch (error: unknown) {
            this.logs.sourceFailed(source, error);
            return null;
        }
    }
}

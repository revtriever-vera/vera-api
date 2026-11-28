import { Injectable } from '@nestjs/common';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { PortfolioSettingsReaderService, PortfolioSettingsView } from '../../allocation/services/portfolio-settings-reader.service';
import { AccountModules, AccountModulesService } from '../../identity/services/account-modules.service';
import { Holding, PortfolioSnapshot, PortfolioSnapshotService } from '../../portfolio/services/portfolio-snapshot.service';
import { ExpenseAverage, SpendingExpenseAverageService } from '../../spending-summary/services/spending-expense-average.service';
import { FinancialAccount, FinancialAccountService } from '../../transactions/services/financial-account.service';
import { computeSustain } from '../domain/sustain-calculator';
import { Sustain, SUSTAIN_CURRENCY, SUSTAIN_RATE_BPS, SustainPortfolioInput, SustainSpendingInput } from '../domain/sustain.types';

export type { Sustain };

@Injectable()
export class SustainReaderService {
    public constructor(
        private readonly modules: AccountModulesService,
        private readonly settings: PortfolioSettingsReaderService,
        private readonly snapshots: PortfolioSnapshotService,
        private readonly expenses: SpendingExpenseAverageService,
        private readonly accounts: FinancialAccountService
    ) {}

    public async read(): Promise<Sustain> {
        const [modules, settings]: [AccountModules, PortfolioSettingsView] = await Promise.all([
            this.modules.current(),
            this.settings.get()
        ]);
        if (settings.baseCurrency !== SUSTAIN_CURRENCY) {
            return computeSustain({ baseCurrency: settings.baseCurrency, portfolio: null, spending: null, rateBps: SUSTAIN_RATE_BPS });
        }
        const [portfolio, spending]: [SustainPortfolioInput | null, SustainSpendingInput | null] = await Promise.all([
            modules.portfolio ? this.portfolio() : Promise.resolve(null),
            modules.spending ? this.spending() : Promise.resolve(null)
        ]);
        return computeSustain({ baseCurrency: settings.baseCurrency, portfolio, spending, rateBps: SUSTAIN_RATE_BPS });
    }

    private async portfolio(): Promise<SustainPortfolioInput> {
        const snapshot: PortfolioSnapshot = await this.snapshots.build(ANY_HOLDER);
        return {
            totalMinor: snapshot.totalMinor,
            asOf: snapshot.asOf,
            empty: snapshot.empty,
            missingQuotes: snapshot.quality.missingQuotes,
            hasSample: snapshot.holdings.some((holding: Holding): boolean => holding.isSample)
        };
    }

    private async spending(): Promise<SustainSpendingInput> {
        const [average, accounts]: [ExpenseAverage, FinancialAccount[]] = await Promise.all([
            this.expenses.trailing(),
            this.accounts.list()
        ]);
        return {
            months: average.months,
            averageMinor: average.averageMinor,
            fixedAverageMinor: average.fixedAverageMinor,
            currentMonth: average.currentMonth,
            latestMonthWithData: average.latestMonthWithData,
            hasSample: accounts.some((account: FinancialAccount): boolean => account.isSample)
        };
    }
}

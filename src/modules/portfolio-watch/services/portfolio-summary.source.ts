import { Injectable } from '@nestjs/common';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { FixedIncomeCompaniesService } from '../../fixed-income/services/fixed-income-companies.service';
import { SummaryLine, SummaryModule, SummaryRequest, WeeklySummarySourcePort } from '../../notices/services/weekly-summary-source.port';
import { InvestmentOperationsReaderService } from '../../positions/services/investment-operations-reader.service';
import { PositionReaderService } from '../../positions/services/position-reader.service';
import { AGENDA_FIXED_INCOME_MATURITY, AGENDA_TREASURY_MATURITY, AgendaItem, isIncomeKind } from '../domain/portfolio-agenda.types';
import { ChangeItem } from '../domain/portfolio-changes.types';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import {
    changeGlancesOf,
    changesLine,
    contributionLine,
    contributionWindowOf,
    hasBuy,
    incomeLine,
    MaturityGlance,
    maturityLine,
    sumByCurrency
} from '../domain/portfolio-summary-lines';
import { WEEKLY_CHANGES_DAYS, weeklyItemsOf } from '../domain/weekly-changes';
import { PortfolioAgendaService } from './portfolio-agenda.service';
import { PortfolioChangesReaderService } from './portfolio-changes-reader.service';

const WEEK_DAYS: number = 7;
const MATURITY_DAYS: number = 30;
const SUMMARY_ORDER: number = 10;
const ACTIVITY_ORDER: number = 30;
const MAX_CHANGES: number = 2;
const DAY_MS: number = 86_400_000;
const MATURITY_KINDS: ReadonlySet<string> = new Set<string>([AGENDA_FIXED_INCOME_MATURITY, AGENDA_TREASURY_MATURITY]);

function shift(date: string, days: number): string {
    return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function expectedIncomeOf(items: readonly AgendaItem[], from: string, to: string): { currency: string; amountMinor: number }[] {
    return items.flatMap((item: AgendaItem): { currency: string; amountMinor: number }[] =>
        isIncomeKind(item.kind) &&
        item.paymentDate !== null &&
        item.paymentDate >= from &&
        item.paymentDate <= to &&
        item.amountForAccountMinor !== null
            ? [{ currency: item.currency, amountMinor: item.amountForAccountMinor }]
            : []
    );
}

function maturityOf(items: readonly AgendaItem[]): MaturityGlance | null {
    const maturities: AgendaItem[] = items.filter((item: AgendaItem): boolean => MATURITY_KINDS.has(item.kind));
    const [first]: AgendaItem[] = maturities;
    if (first === undefined) {
        return null;
    }
    return {
        name: first.name,
        date: first.date,
        amountMinor: first.amountForAccountMinor,
        currency: first.currency,
        others: maturities.length - 1
    };
}

@Injectable()
export class PortfolioSummarySource extends WeeklySummarySourcePort {
    public readonly module: SummaryModule = 'portfolio';
    public readonly order: number = SUMMARY_ORDER;

    public constructor(
        private readonly ledger: PortfolioIncomeLedgerDomain,
        private readonly agenda: PortfolioAgendaService,
        private readonly positions: PositionReaderService,
        private readonly fixedIncome: FixedIncomeCompaniesService
    ) {
        super();
    }

    public async companyIdsWithData(): Promise<readonly string[]> {
        return [
            ...new Set([...(await this.positions.companyIdsWithRealPositions()), ...(await this.fixedIncome.companyIdsWithRealTitles())])
        ];
    }

    public async linesFor(request: SummaryRequest): Promise<SummaryLine[]> {
        const items: AgendaItem[] = await this.agenda.build({ from: request.date, to: shift(request.date, MATURITY_DAYS) }, ANY_HOLDER);
        const received: Map<string, number> = sumByCurrency(
            await this.ledger.paidBetween(shift(request.date, -WEEK_DAYS), shift(request.date, -1))
        );
        const expected: Map<string, number> = sumByCurrency(expectedIncomeOf(items, request.date, shift(request.date, WEEK_DAYS - 1)));
        const lines: (SummaryLine | null)[] = [
            incomeLine(request.locale, received, expected),
            maturityLine(request.locale, maturityOf(items))
        ];
        return lines.filter((line: SummaryLine | null): line is SummaryLine => line !== null);
    }
}

/** O aporte do mês e o que mudou na carteira, depois das linhas de gastos (ordem 30). As contas do backfill vêm de `PortfolioSummarySource`. */
@Injectable()
export class PortfolioActivitySummarySource extends WeeklySummarySourcePort {
    public readonly module: SummaryModule = 'portfolio';
    public readonly order: number = ACTIVITY_ORDER;

    public constructor(
        private readonly operations: InvestmentOperationsReaderService,
        private readonly changes: PortfolioChangesReaderService
    ) {
        super();
    }

    public companyIdsWithData(): Promise<readonly string[]> {
        return Promise.resolve([]);
    }

    public async linesFor(request: SummaryRequest): Promise<SummaryLine[]> {
        const lines: (SummaryLine | null)[] = [await this.contribution(request), await this.changesOf(request)];
        return lines.filter((line: SummaryLine | null): line is SummaryLine => line !== null);
    }

    private async contribution(request: SummaryRequest): Promise<SummaryLine | null> {
        const window: ReturnType<typeof contributionWindowOf> = contributionWindowOf(request.date);
        if (window === null || hasBuy(await this.operations.tradedBetween(window.monthStart, request.date))) {
            return null;
        }
        return hasBuy(await this.operations.tradedBetween(window.lookbackStart, window.lookbackEnd))
            ? contributionLine(request.locale, request.date)
            : null;
    }

    private async changesOf(request: SummaryRequest): Promise<SummaryLine | null> {
        const items: ChangeItem[] = await this.changes.items({ days: WEEKLY_CHANGES_DAYS, classId: null, holder: ANY_HOLDER }, request.now);
        return changesLine(request.locale, changeGlancesOf(weeklyItemsOf(items), MAX_CHANGES));
    }
}

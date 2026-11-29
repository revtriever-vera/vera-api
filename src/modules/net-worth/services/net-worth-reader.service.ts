import { Injectable } from '@nestjs/common';
import { ANY_HOLDER, HolderFilter } from '../../../shared/holder/holder-filter';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { ExchangeRateReaderService, StoredRate } from '../../market-data/services/exchange-rate-reader.service';
import { PortfolioSnapshot, PortfolioSnapshotService } from '../../portfolio/services/portfolio-snapshot.service';
import { MonthlyInvestments, PortfolioEvolutionReaderService } from '../../portfolio-watch/services/portfolio-evolution-reader.service';
import { assertHistoryMonths, firstDayOf, historyWindowOf } from '../domain/net-worth-history';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';
import { NetWorthItemNotFoundError } from '../domain/net-worth.errors';
import { NetWorthItem } from '../domain/net-worth.types';
import { NetWorthHistory, NetWorthItemDetail, NetWorthOverview } from '../validation/net-worth.schemas';
import { toHistory } from './net-worth-history.mapper';
import { BaseConversion, InvestmentsTotal, toBaseOf, toItemDetail, toOverview } from './net-worth-view.mapper';

export type { NetWorthHistory, NetWorthItemDetail, NetWorthItemView, NetWorthOverview } from '../validation/net-worth.schemas';

const BRL: string = 'BRL';
const NOON_UTC: string = 'T12:00:00Z';
const NO_INVESTMENTS: MonthlyInvestments = { empty: true, months: [] };

interface NetWorthState {
    readonly today: string;
    readonly snapshot: PortfolioSnapshot;
    readonly items: NetWorthItem[];
    readonly overview: NetWorthOverview;
}

function conversionOf(snapshot: PortfolioSnapshot): BaseConversion {
    return { baseCurrency: snapshot.baseCurrency, brlPerUnit: snapshot.usdRate?.brlPerUnit ?? null };
}

@Injectable()
export class NetWorthReaderService {
    public constructor(
        private readonly items: NetWorthItemDomain,
        private readonly snapshots: PortfolioSnapshotService,
        private readonly modules: AccountModulesService,
        private readonly timezones: CompanyTimezoneService,
        private readonly evolution: PortfolioEvolutionReaderService,
        private readonly rates: ExchangeRateReaderService
    ) {}

    public async overview(filter: HolderFilter, now: Date = new Date()): Promise<NetWorthOverview> {
        return (await this.stateOf(filter, now)).overview;
    }

    public async history(months: number, now: Date = new Date()): Promise<NetWorthHistory> {
        assertHistoryMonths(months);
        const state: NetWorthState = await this.stateOf(ANY_HOLDER, now);
        const window: string[] = historyWindowOf(state.today, months);
        const monthly: MonthlyInvestments = state.overview.investments.included
            ? await this.evolution.monthlyTotals(state.today)
            : NO_INVESTMENTS;
        const conversions: Map<string, BaseConversion> = await this.conversionsOf(state.snapshot.baseCurrency, window);
        return toHistory({ ...state, window, monthly, conversions }, conversionOf(state.snapshot));
    }

    private async stateOf(filter: HolderFilter, now: Date): Promise<NetWorthState> {
        const today: string = await this.timezones.todayInCompany(now);
        const snapshot: PortfolioSnapshot = await this.snapshots.build(filter);
        const included: boolean = (await this.modules.current()).portfolio;
        const investments: InvestmentsTotal = {
            included,
            valueMinor: included ? snapshot.totalMinor : 0,
            missingQuotes: included ? snapshot.quality.missingQuotes : 0
        };
        const items: NetWorthItem[] = await this.items.list(filter);
        return { today, snapshot, items, overview: toOverview(items, investments, conversionOf(snapshot), today) };
    }

    private async conversionsOf(baseCurrency: string, window: readonly string[]): Promise<Map<string, BaseConversion>> {
        const conversions: Map<string, BaseConversion> = new Map<string, BaseConversion>();
        for (const month of window) {
            const rate: StoredRate | null =
                baseCurrency === BRL ? null : await this.rates.latest(baseCurrency, new Date(`${firstDayOf(month)}${NOON_UTC}`));
            conversions.set(month, { baseCurrency, brlPerUnit: rate?.brlPerUnit ?? null });
        }
        return conversions;
    }

    public async item(id: string): Promise<NetWorthItemDetail> {
        const item: NetWorthItem | null = await this.items.findById(id);
        if (item === null) {
            throw new NetWorthItemNotFoundError(id);
        }
        return this.detailOf(item);
    }

    public async detailOf(item: NetWorthItem): Promise<NetWorthItemDetail> {
        const today: string = await this.timezones.todayInCompany();
        const snapshot: PortfolioSnapshot = await this.snapshots.build(ANY_HOLDER);
        return toItemDetail(item, today, toBaseOf(conversionOf(snapshot)));
    }
}

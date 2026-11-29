import { Injectable } from '@nestjs/common';
import { ANY_HOLDER, HolderFilter } from '../../../shared/holder/holder-filter';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { PortfolioSnapshot, PortfolioSnapshotService } from '../../portfolio/services/portfolio-snapshot.service';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';
import { NetWorthItemNotFoundError } from '../domain/net-worth.errors';
import { NetWorthItem } from '../domain/net-worth.types';
import { NetWorthItemDetail, NetWorthOverview } from '../validation/net-worth.schemas';
import { BaseConversion, InvestmentsTotal, toBaseOf, toItemDetail, toOverview } from './net-worth-view.mapper';

export type { NetWorthItemDetail, NetWorthItemView, NetWorthOverview } from '../validation/net-worth.schemas';

function conversionOf(snapshot: PortfolioSnapshot): BaseConversion {
    return { baseCurrency: snapshot.baseCurrency, brlPerUnit: snapshot.usdRate?.brlPerUnit ?? null };
}

@Injectable()
export class NetWorthReaderService {
    public constructor(
        private readonly items: NetWorthItemDomain,
        private readonly snapshots: PortfolioSnapshotService,
        private readonly modules: AccountModulesService,
        private readonly timezones: CompanyTimezoneService
    ) {}

    public async overview(filter: HolderFilter): Promise<NetWorthOverview> {
        const today: string = await this.timezones.todayInCompany();
        const snapshot: PortfolioSnapshot = await this.snapshots.build(filter);
        const included: boolean = (await this.modules.current()).portfolio;
        const investments: InvestmentsTotal = {
            included,
            valueMinor: included ? snapshot.totalMinor : 0,
            missingQuotes: included ? snapshot.quality.missingQuotes : 0
        };
        return toOverview(await this.items.list(filter), investments, conversionOf(snapshot), today);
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

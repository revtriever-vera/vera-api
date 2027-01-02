import type { Insertable, Selectable } from 'kysely';
import type { PortfolioGroupContributions } from '../../../core/database/generated/database.types';
import type { InvestmentGroup } from '../../portfolio/services/holding-groups.service';

export type GroupContributionRow = Selectable<PortfolioGroupContributions>;
export type NewGroupContributionRow = Insertable<PortfolioGroupContributions>;

export interface GroupContributionAllocation {
    readonly group: InvestmentGroup;
    readonly amountMinor: number;
}

export interface RegisteredGroupContributionAllocation extends GroupContributionAllocation {
    readonly balanceId: string;
}

export interface GroupContributionRegistration {
    readonly id: string;
    readonly requestId: string;
    readonly changeId: string;
    readonly amountMinor: number;
    readonly valueDate: string;
    readonly requestedValueDate: string | null;
    readonly totalBeforeMinor: number;
    readonly totalAfterMinor: number;
    readonly allocations: readonly RegisteredGroupContributionAllocation[];
    readonly createdAt: string;
    readonly undoneAt: string | null;
}

export interface RecordGroupContributionInput {
    readonly requestId: string;
    readonly changeId: string;
    readonly amountMinor: number;
    readonly valueDate: string;
    readonly requestedValueDate: string | null;
    readonly totalBeforeMinor: number;
    readonly totalAfterMinor: number;
    readonly allocations: readonly RegisteredGroupContributionAllocation[];
}

export interface GroupContributionExportItem {
    readonly requestId: string;
    readonly changeId: string;
    readonly currency: 'BRL';
    readonly amountMinor: number;
    readonly valueDate: string;
    readonly totalBeforeMinor: number;
    readonly totalAfterMinor: number;
    readonly allocations: readonly RegisteredGroupContributionAllocation[];
    readonly createdAt: string;
    readonly undoneAt: string | null;
}

export interface GroupContributionsExport {
    readonly registrations: GroupContributionExportItem[];
}

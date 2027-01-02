import { ExposureItem, fgcExposureOf } from '../../fixed-income-coverage/services/fgc-exposure';
import { localLogoPath } from '../../issuers/services/bank-brand';
import { IssuerDirectoryService, ResolvedIssuer } from '../../issuers/services/issuer-directory.service';
import type { GroupedTitleDetails } from '../../portfolio/services/holding-groups.service';
import type { UnifiedGroupSummary, UnifiedPortfolioItem } from '../domain/unified-portfolio.types';
import type { UnifiedPortfolioResponse } from '../validation/unified-portfolio.schemas';
import type { UnifiedSnapshot } from './unified-portfolio.service';

type GroupResponse = UnifiedPortfolioResponse['groups'][number];
type ItemResponse = GroupResponse['items'][number];

function titleOf(item: UnifiedPortfolioItem, titles: UnifiedSnapshot['titles']): GroupedTitleDetails | undefined {
    if (item.kind === 'fixed_income') {
        return titles.get(item.id);
    }
    return item.replaces?.kind === 'fixed_income' ? titles.get(item.replaces.id) : undefined;
}

function bankOf(
    item: UnifiedPortfolioItem,
    title: GroupedTitleDetails | undefined,
    issuers: IssuerDirectoryService
): ResolvedIssuer | null {
    if (item.kind === 'fixed_income' && title?.issuerId) {
        return issuers.resolve(title.issuerId);
    }
    return issuers.bankNamed(item.bank);
}

function exposureOf(item: UnifiedPortfolioItem, title: GroupedTitleDetails | undefined, bank: ResolvedIssuer | null): ExposureItem {
    return {
        id: item.id,
        holderUserId: title?.holderUserId ?? null,
        currency: title?.currency ?? item.nativeCurrency,
        matured: title?.matured ?? item.matured,
        product: item.product,
        bank,
        valueMinor: item.valueMinor
    };
}

function eligibleSource(item: UnifiedPortfolioItem): boolean {
    if (item.uncertain || item.isGroupTotal || item.balanceSource === 'contribution') {
        return false;
    }
    if (item.kind === 'fixed_income' || item.replaces?.kind === 'fixed_income') {
        return true;
    }
    return item.kind === 'balance' && item.group === 'fixed_income' && item.replaces === null;
}

export function unifiedResponseOf(snapshot: UnifiedSnapshot, issuers: IssuerDirectoryService): UnifiedPortfolioResponse {
    const exposure: ExposureItem[] = [];
    const itemOf = (item: UnifiedPortfolioItem): ItemResponse => {
        const title: GroupedTitleDetails | undefined = titleOf(item, snapshot.titles);
        const bank: ResolvedIssuer | null = bankOf(item, title, issuers);
        if (eligibleSource(item)) {
            exposure.push(exposureOf(item, title, bank));
        }
        return { ...item, institutionLogoUrl: localLogoPath(bank?.id ?? null) };
    };
    const groups: GroupResponse[] = snapshot.portfolio.groups.map((group: UnifiedGroupSummary): GroupResponse => ({
        ...group,
        items: group.items.map(itemOf)
    }));
    return { ...snapshot.portfolio, groups, fgc: fgcExposureOf(exposure) };
}

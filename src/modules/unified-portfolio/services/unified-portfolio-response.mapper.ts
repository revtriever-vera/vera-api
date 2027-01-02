import { ExposureItem, fgcExposureOf } from '../../fixed-income-coverage/services/fgc-exposure';
import type { IssuerDirectoryService, ResolvedIssuer } from '../../issuers/services/issuer-directory.service';
import type { GroupedTitleDetails } from '../../portfolio/services/holding-groups.service';
import type { UnifiedGroupSummary, UnifiedPortfolioItem } from '../domain/unified-portfolio.types';
import type { UnifiedPortfolioResponse } from '../validation/unified-portfolio.schemas';
import type { UnifiedSnapshot } from './unified-portfolio.service';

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
    if (!title?.issuerId) {
        return issuers.bankNamed(item.bank);
    }
    const corrected: ResolvedIssuer | null = item.kind === 'balance' ? issuers.bankNamed(item.bank) : null;
    return corrected ?? issuers.resolve(title.issuerId);
}

function exposureOf(item: UnifiedPortfolioItem, snapshot: UnifiedSnapshot, issuers: IssuerDirectoryService): ExposureItem {
    const title: GroupedTitleDetails | undefined = titleOf(item, snapshot.titles);
    return {
        id: item.id,
        holderUserId: title?.holderUserId ?? snapshot.onlyHolderUserId,
        currency: title?.currency ?? item.nativeCurrency,
        matured: title?.matured ?? item.matured,
        product: title?.kind ?? item.product,
        bank: bankOf(item, title, issuers),
        valueMinor: item.valueMinor
    };
}

function eligibleSource(item: UnifiedPortfolioItem): boolean {
    if (item.uncertain || item.isGroupTotal) {
        return false;
    }
    if (item.kind === 'fixed_income' || item.replaces?.kind === 'fixed_income') {
        return true;
    }
    return item.kind === 'balance' && item.group === 'fixed_income' && item.replaces === null;
}

export function unifiedResponseOf(snapshot: UnifiedSnapshot, issuers: IssuerDirectoryService): UnifiedPortfolioResponse {
    const exposure: ExposureItem[] = snapshot.portfolio.groups
        .flatMap((group: UnifiedGroupSummary): UnifiedPortfolioItem[] => group.items)
        .filter(eligibleSource)
        .map((item: UnifiedPortfolioItem): ExposureItem => exposureOf(item, snapshot, issuers));
    return { ...snapshot.portfolio, fgc: fgcExposureOf(exposure) };
}

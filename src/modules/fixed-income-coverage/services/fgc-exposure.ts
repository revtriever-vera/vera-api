import { bankDisplayName, localLogoPath } from '../../issuers/services/bank-brand';
import type { ResolvedIssuer } from '../../issuers/services/issuer-directory.service';
import { issuerIsCovered } from '../domain/fgc-rule';
import { FGC_COVERED_TITLE_KINDS, FGC_CURRENCY, FGC_LIMIT_PER_GROUP_MINOR, FGC_NEAR_FROM_MINOR } from '../domain/fgc.constants';

const COVERED_PRODUCTS: ReadonlySet<string> = new Set([
    ...FGC_COVERED_TITLE_KINDS,
    'rdb',
    'lcd',
    'conta',
    'conta corrente',
    'checking',
    'checking_account',
    'poupança',
    'poupanca',
    'conta poupança',
    'conta poupanca',
    'savings',
    'savings_account'
]);

export interface ExposureItem {
    readonly id: string;
    readonly holderUserId: string | null;
    readonly bank: ResolvedIssuer | null;
    readonly product: string | null;
    readonly currency: string;
    readonly matured: boolean;
    readonly valueMinor: number;
}

interface ExposureBucket {
    readonly holderUserId: string | null;
    readonly firstBank: ResolvedIssuer;
    readonly itemIds: string[];
    multipleBanks: boolean;
    totalMinor: number;
}

interface ExposureGroup {
    readonly holderUserId: string | null;
    readonly groupId: string;
    readonly groupName: string;
    readonly displayName: string;
    readonly institutionLogoUrl: string | null;
    readonly totalMinor: number;
    readonly state: 'above' | 'near' | 'none';
    readonly itemIds: string[];
}

export interface FgcExposure {
    readonly limitPerGroupMinor: number;
    readonly nearFromMinor: number;
    readonly groups: ExposureGroup[];
}

function stateOf(totalMinor: number): ExposureGroup['state'] {
    if (totalMinor >= FGC_LIMIT_PER_GROUP_MINOR) {
        return 'above';
    }
    return totalMinor >= FGC_NEAR_FROM_MINOR ? 'near' : 'none';
}

function groupOf(bucket: ExposureBucket): ExposureGroup {
    const { holderUserId, firstBank, multipleBanks, totalMinor, itemIds } = bucket;
    return {
        holderUserId,
        groupId: firstBank.groupId,
        groupName: firstBank.groupName,
        displayName: multipleBanks ? firstBank.groupName : bankDisplayName(firstBank),
        institutionLogoUrl: multipleBanks ? null : localLogoPath(firstBank.id),
        state: stateOf(totalMinor),
        totalMinor,
        itemIds
    };
}

function eligible(item: ExposureItem): boolean {
    return (
        !item.matured &&
        item.currency === FGC_CURRENCY &&
        item.valueMinor > 0 &&
        COVERED_PRODUCTS.has(item.product?.trim().toLowerCase() ?? '')
    );
}

function accumulate(buckets: Map<string, ExposureBucket>, item: ExposureItem): void {
    const { bank, holderUserId } = item;
    if (bank === null || !issuerIsCovered(bank) || !eligible(item)) {
        return;
    }
    const key: string = `${holderUserId ?? 'all'}:${bank.groupId}`;
    const bucket: ExposureBucket = buckets.get(key) ?? { holderUserId, firstBank: bank, multipleBanks: false, totalMinor: 0, itemIds: [] };
    bucket.multipleBanks ||= bucket.firstBank.id !== bank.id;
    bucket.totalMinor += item.valueMinor;
    bucket.itemIds.push(item.id);
    buckets.set(key, bucket);
}

function onlyHolderOf(items: readonly ExposureItem[]): string | null {
    const holders: string[] = [
        ...new Set(items.flatMap((item: ExposureItem): string[] => (item.holderUserId === null ? [] : [item.holderUserId])))
    ];
    return holders.length === 1 ? (holders[0] ?? null) : null;
}

export function fgcExposureOf(items: readonly ExposureItem[]): FgcExposure {
    const buckets: Map<string, ExposureBucket> = new Map();
    const onlyHolder: string | null = onlyHolderOf(items);
    for (const item of items) {
        accumulate(buckets, { ...item, holderUserId: item.holderUserId ?? onlyHolder });
    }
    return {
        limitPerGroupMinor: FGC_LIMIT_PER_GROUP_MINOR,
        nearFromMinor: FGC_NEAR_FROM_MINOR,
        groups: [...buckets.values()].map(groupOf).sort((a: ExposureGroup, b: ExposureGroup): number => b.totalMinor - a.totalMinor)
    };
}

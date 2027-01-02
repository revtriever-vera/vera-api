import { normalizedWords } from '../../../shared/text/text-search';
import { bankDisplayName, localLogoPath } from '../../issuers/services/bank-brand';
import type { ResolvedIssuer } from '../../issuers/services/issuer-directory.service';
import { isCoveredKind, issuerIsCovered } from '../domain/fgc-rule';
import { FGC_CURRENCY, FGC_LIMIT_PER_GROUP_MINOR, FGC_NEAR_FROM_MINOR } from '../domain/fgc.constants';

const OTHER_COVERED_PRODUCTS: RegExp = /^(rdbs?|lcds?|contas?|poupancas?|checking|savings)$/;
const EXCLUDED_PRODUCT: RegExp = /^(tesouro|debentures?|cris?|cras?|fundos?)$/;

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

function coveredProduct(product: string | null): boolean {
    const words: readonly string[] = normalizedWords(product ?? '');
    if (words.some((word: string): boolean => EXCLUDED_PRODUCT.test(word))) {
        return false;
    }
    return words.some((word: string): boolean => isCoveredKind(word.replace(/s$/, '')) || OTHER_COVERED_PRODUCTS.test(word));
}

function eligible(item: ExposureItem): boolean {
    return !item.matured && item.currency === FGC_CURRENCY && item.valueMinor > 0 && coveredProduct(item.product);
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

export function fgcExposureOf(items: readonly ExposureItem[]): FgcExposure {
    const buckets: Map<string, ExposureBucket> = new Map();
    for (const item of items) {
        accumulate(buckets, item);
    }
    return {
        limitPerGroupMinor: FGC_LIMIT_PER_GROUP_MINOR,
        nearFromMinor: FGC_NEAR_FROM_MINOR,
        groups: [...buckets.values()].map(groupOf).sort((a: ExposureGroup, b: ExposureGroup): number => b.totalMinor - a.totalMinor)
    };
}

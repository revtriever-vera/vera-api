import providerCategoryMapJson from '../data/provider-category-map.json';
import { ProviderCategoryEntry, providerCategoryMapSchema } from '../validation/data.schemas';
import { SYSTEM_CATEGORY_KEYS, SystemCategoryKey } from './categories.types';

export type ProviderCategoryIndex = ReadonlyMap<string, SystemCategoryKey>;

const PROVIDER_CATEGORY_ID: RegExp = /^\d{8}$/;
const INCOME_ONLY: ReadonlySet<SystemCategoryKey> = new Set<SystemCategoryKey>([
    SYSTEM_CATEGORY_KEYS.income,
    SYSTEM_CATEGORY_KEYS.otherIncome
]);

export function buildProviderCategoryIndex(entries: readonly ProviderCategoryEntry[]): ProviderCategoryIndex {
    return new Map<string, SystemCategoryKey>(
        entries.map((entry: ProviderCategoryEntry): [string, SystemCategoryKey] => [entry.providerId, entry.category])
    );
}

function candidateIds(providerCategoryId: string): readonly string[] {
    return [providerCategoryId, `${providerCategoryId.slice(0, 4)}0000`, `${providerCategoryId.slice(0, 2)}000000`];
}

export function mapProviderCategory(
    index: ProviderCategoryIndex,
    providerCategoryId: string | null,
    amountMinor: number
): SystemCategoryKey | null {
    if (providerCategoryId === null || !PROVIDER_CATEGORY_ID.test(providerCategoryId)) {
        return null;
    }
    const found: string | undefined = candidateIds(providerCategoryId).find((id: string): boolean => index.has(id));
    const category: SystemCategoryKey | undefined = found === undefined ? undefined : index.get(found);
    if (category === undefined || (INCOME_ONLY.has(category) && amountMinor <= 0)) {
        return null;
    }
    return category;
}

export const PROVIDER_CATEGORY_INDEX: ProviderCategoryIndex = buildProviderCategoryIndex(
    providerCategoryMapSchema.parse(providerCategoryMapJson)
);

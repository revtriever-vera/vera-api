import { describe, expect, it } from 'vitest';
import providerCategoryMapJson from '../data/provider-category-map.json';
import { ProviderCategoryEntry, providerCategoryMapSchema } from '../validation/data.schemas';
import { isSystemCategoryKey } from './system-categories';

const ENTRIES: ProviderCategoryEntry[] = providerCategoryMapSchema.parse(providerCategoryMapJson);

describe('provider-category-map.json', () => {
    it('passa pelo schema com ids de oito dígitos', () => {
        expect(providerCategoryMapSchema.safeParse(providerCategoryMapJson).success).toBe(true);
    });

    it('todo category é uma systemKey válida', () => {
        expect(ENTRIES.filter((entry: ProviderCategoryEntry) => !isSystemCategoryKey(entry.category))).toEqual([]);
    });

    it('não repete id e fica ordenado', () => {
        const ids: string[] = ENTRIES.map((entry: ProviderCategoryEntry) => entry.providerId);

        expect(new Set(ids).size).toBe(ids.length);
        expect(ids).toEqual([...ids].sort());
    });

    it('deixa de fora empréstimos e transferências para terceiros, mantendo 23000000 para lançamentos legados', () => {
        const topLevel: Set<string> = new Set(ENTRIES.map((entry: ProviderCategoryEntry) => entry.providerId.slice(0, 2)));

        expect(topLevel.has('02')).toBe(false);
        expect(topLevel.has('05')).toBe(false);
        expect(topLevel.has('06')).toBe(false);
        expect(ENTRIES.find((entry: ProviderCategoryEntry) => entry.providerId === '23000000')).toEqual({
            providerId: '23000000',
            category: 'leisure'
        });
    });

    it('mapeia os 20 ids de nível 1 suportados pelo mapa', () => {
        expect(ENTRIES).toHaveLength(20);
    });
});

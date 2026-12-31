import { describe, expect, it } from 'vitest';
import {
    buildProviderCategoryIndex,
    mapProviderCategory,
    PROVIDER_CATEGORY_INDEX,
    ProviderCategoryIndex
} from './provider-category-mapper';

const INDEX: ProviderCategoryIndex = buildProviderCategoryIndex([
    { providerId: '11000000', category: 'eating_out' },
    { providerId: '11020000', category: 'groceries' },
    { providerId: '11020005', category: 'shopping' },
    { providerId: '01000000', category: 'income' }
]);

describe('mapProviderCategory', () => {
    it('o id exato vence o nível 2, que vence o nível 1', () => {
        expect(mapProviderCategory(INDEX, '11020005', -100)).toBe('shopping');
        expect(mapProviderCategory(INDEX, '11020009', -100)).toBe('groceries');
        expect(mapProviderCategory(INDEX, '11990000', -100)).toBe('eating_out');
    });

    it('id fora do mapa ou do formato devolve nulo', () => {
        expect(mapProviderCategory(INDEX, '05000000', -100)).toBeNull();
        expect(mapProviderCategory(INDEX, '05100000', -100)).toBeNull();
        expect(mapProviderCategory(INDEX, 'abc', -100)).toBeNull();
        expect(mapProviderCategory(INDEX, '1100', -100)).toBeNull();
        expect(mapProviderCategory(INDEX, null, -100)).toBeNull();
    });

    it('renda só vale para entrada', () => {
        expect(mapProviderCategory(INDEX, '01020000', 100)).toBe('income');
        expect(mapProviderCategory(INDEX, '01020000', -100)).toBeNull();
        expect(mapProviderCategory(INDEX, '01020000', 0)).toBeNull();
    });

    it('o mapa real deixa fora empréstimos e transferências para terceiros e mantém 23000000 para recategorização legada', () => {
        expect(mapProviderCategory(PROVIDER_CATEGORY_INDEX, '05000000', -100)).toBeNull();
        expect(mapProviderCategory(PROVIDER_CATEGORY_INDEX, '06010000', -100)).toBeNull();
        expect(mapProviderCategory(PROVIDER_CATEGORY_INDEX, '02000000', -100)).toBeNull();
        expect(mapProviderCategory(PROVIDER_CATEGORY_INDEX, '23000000', -100)).toBe('leisure');
        expect(mapProviderCategory(PROVIDER_CATEGORY_INDEX, '23010000', -100)).toBe('leisure');
        expect(mapProviderCategory(PROVIDER_CATEGORY_INDEX, '11000000', -100)).toBe('eating_out');
        expect(mapProviderCategory(PROVIDER_CATEGORY_INDEX, '04000000', -100)).toBe('own_transfer');
    });
});

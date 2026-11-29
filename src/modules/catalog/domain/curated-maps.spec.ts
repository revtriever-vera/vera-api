import { describe, expect, it } from 'vitest';
import cryptoCuratedAssetsJson from '../data/crypto-curated-assets.json';
import etfClassMapJson from '../data/etf-class-map.json';
import popularAssetsJson from '../data/popular-assets.json';
import seedAssetsJson from '../data/seed-assets.json';
import usCuratedAssetsJson from '../data/us-curated-assets.json';
import usReitMapJson from '../data/us-reit-map.json';
import {
    CuratedEntry,
    cryptoCuratedAssetsSchema,
    curatedEtfMapSchema,
    curatedMapSchema,
    popularAssetsSchema,
    PopularAssets,
    SeedAsset,
    seedAssetsSchema,
    usCuratedAssetsSchema
} from '../validation/curated-maps.schemas';
import { B3_ETF_MAP, US_REIT_MAP } from './curated-maps';

const MAPS: ReadonlyArray<readonly [string, unknown]> = [
    ['etf-class-map.json', etfClassMapJson],
    ['us-reit-map.json', usReitMapJson]
];

const SCHEMAS: Readonly<Record<string, typeof curatedMapSchema>> = {
    'etf-class-map.json': curatedEtfMapSchema,
    'us-reit-map.json': curatedMapSchema
};

describe.each(MAPS)('%s', (name: string, json: unknown) => {
    it('passes the schema with class keys from the standard set', () => {
        expect(SCHEMAS[name]?.safeParse(json).success).toBe(true);
    });

    it('has no duplicated symbol and is sorted by symbol', () => {
        const symbols: string[] = (json as CuratedEntry[]).map((entry: CuratedEntry) => entry.symbol);

        expect(new Set(symbols).size).toBe(symbols.length);
        expect(symbols).toEqual([...symbols].sort());
    });
});

describe('curated maps', () => {
    it('indexes both maps by symbol', () => {
        expect(B3_ETF_MAP.get('IVVB11')).toEqual({ symbol: 'IVVB11', cnpj: '19909560000191', classKey: 'acoes_eua', dollarExposure: true });
        expect(US_REIT_MAP.get('VNQ')?.classKey).toBe('reits');
    });

    it('maps every US REIT entry to reits', () => {
        expect([...US_REIT_MAP.values()].every((entry: CuratedEntry) => entry.classKey === 'reits')).toBe(true);
    });

    it('marks dollar exposure only on ETFs that hold US assets', () => {
        const exposed: string[] = [...B3_ETF_MAP.values()]
            .filter((entry: CuratedEntry) => entry.dollarExposure)
            .map((entry: CuratedEntry) => entry.symbol);

        expect(exposed).toEqual(['IVVB11', 'NASD11', 'SPXI11']);
    });
});

describe('seed and popular assets', () => {
    it('keeps the seed assets valid and unique by market and external id', () => {
        const seed: SeedAsset[] = seedAssetsSchema.parse(seedAssetsJson);
        const keys: string[] = seed.map((asset: SeedAsset) => `${asset.market}|${asset.externalId}`);

        expect(new Set(keys).size).toBe(keys.length);
    });

    it('only references assets that exist in the seed', () => {
        const seed: SeedAsset[] = seedAssetsSchema.parse(seedAssetsJson);
        const known: Set<string> = new Set(seed.map((asset: SeedAsset) => `${asset.market}|${asset.externalId}`));
        const popular: PopularAssets = popularAssetsSchema.parse(popularAssetsJson);

        const missing: string[] = Object.values(popular)
            .flat()
            .map((entry) => `${entry.market}|${entry.externalId}`)
            .filter((key: string) => !known.has(key));

        expect(missing).toEqual([]);
    });

    it('includes the assets of the prototype example portfolio', () => {
        const seed: SeedAsset[] = seedAssetsSchema.parse(seedAssetsJson);
        const symbols: Set<string> = new Set(seed.map((asset: SeedAsset) => asset.symbol));

        for (const symbol of ['ITUB4', 'WEGE3', 'PETR4', 'HGLG11', 'KNRI11', 'IVVB11', 'VOO', 'AAPL', 'MSFT', 'O', 'VNQ', 'BTC', 'ETH']) {
            expect(symbols.has(symbol)).toBe(true);
        }
    });
});

describe('curated source lists', () => {
    const us: SeedAsset[] = usCuratedAssetsSchema.parse(usCuratedAssetsJson);
    const crypto: SeedAsset[] = cryptoCuratedAssetsSchema.parse(cryptoCuratedAssetsJson);

    it.each([
        ['us-curated-assets.json', us],
        ['crypto-curated-assets.json', crypto]
    ])('%s is sorted by symbol with no repeated symbol or external id', (_name: string, list: SeedAsset[]) => {
        const symbols: string[] = list.map((asset: SeedAsset) => asset.symbol);

        expect(symbols).toEqual([...symbols].sort());
        expect(new Set(symbols).size).toBe(list.length);
        expect(new Set(list.map((asset: SeedAsset) => asset.externalId)).size).toBe(list.length);
    });

    it('uses the ticker as the external id of every US asset', () => {
        expect(us.filter((asset: SeedAsset) => asset.externalId !== asset.symbol)).toEqual([]);
    });

    it('lists every US REIT of the curated map', () => {
        const symbols: Set<string> = new Set(us.map((asset: SeedAsset) => asset.symbol));

        expect([...US_REIT_MAP.keys()].filter((symbol: string) => !symbols.has(symbol))).toEqual([]);
    });

    it('gives each crypto a distinct rank', () => {
        expect(new Set(crypto.map((asset: SeedAsset) => asset.rank)).size).toBe(crypto.length);
    });

    it('keeps the seed ids of every US and crypto asset with the same symbol', () => {
        const seed: SeedAsset[] = seedAssetsSchema.parse(seedAssetsJson);
        const curated: ReadonlyMap<string, string> = new Map<string, string>(
            [...us, ...crypto].map((asset: SeedAsset): [string, string] => [`${asset.market}|${asset.externalId}`, asset.symbol])
        );

        const mismatched: string[] = seed
            .filter((asset: SeedAsset) => asset.market === 'US' || asset.market === 'CRYPTO')
            .filter((asset: SeedAsset) => curated.get(`${asset.market}|${asset.externalId}`) !== asset.symbol)
            .map((asset: SeedAsset) => asset.externalId);

        expect(mismatched).toEqual([]);
    });
});

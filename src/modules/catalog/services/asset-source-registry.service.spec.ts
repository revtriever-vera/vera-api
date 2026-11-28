import { ConfigType } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogConfig } from '../config/catalog.config';
import { CatalogSource } from '../domain/catalog.types';
import { CuratedAssetSourceDriver } from '../drivers/curated-asset-source.driver';
import { MockAssetSourceDriver } from '../drivers/mock-asset-source.driver';
import { AssetSourcePort } from '../ports/asset-source.port';
import { AssetSourceRegistryService, selectAssetSources } from './asset-source-registry.service';

type Config = ConfigType<typeof catalogConfig>;

function live(source: CatalogSource): AssetSourcePort {
    return { source, delistsUnseen: true, fetchAll: async () => Promise.resolve([]) };
}

const LIVE: Record<CatalogSource, AssetSourcePort> = {
    b3: live('b3'),
    us: live('us'),
    crypto: live('crypto'),
    tesouro: live('tesouro'),
    cvm_funds: live('cvm_funds')
};

function config(partial: Partial<Config>): Config {
    return { CATALOG_DRIVER: 'live', ...partial } as Config;
}

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('selectAssetSources', () => {
    it('serves the five mock drivers in mock mode, whatever the keys', () => {
        const sources: AssetSourcePort[] = selectAssetSources(config({ CATALOG_DRIVER: 'mock', FINNHUB_API_KEY: 'x' }), LIVE);

        expect(sources.map((source: AssetSourcePort) => source.source)).toEqual(['b3', 'us', 'crypto', 'tesouro', 'cvm_funds']);
        expect(sources.every((source: AssetSourcePort) => source instanceof MockAssetSourceDriver)).toBe(true);
    });

    it('registers the live driver of a source with its key, the curated one without it, and the Tesouro only with its URL', () => {
        const sources: AssetSourcePort[] = selectAssetSources(
            config({ FINNHUB_API_KEY: 'chave-falsa', TESOURO_PRICES_CSV_URL: 'https://tesouro.example/p.csv' }),
            LIVE
        );

        expect(sources.map((source: AssetSourcePort) => source.source)).toEqual(['b3', 'us', 'crypto', 'tesouro', 'cvm_funds']);
        expect(sources[1]).toBe(LIVE.us);
        expect(sources[2]).toBeInstanceOf(CuratedAssetSourceDriver);
    });

    it('chooses the curated drivers when the keys are written as unset', () => {
        vi.stubEnv('IS_LOCAL', 'false');
        vi.stubEnv('FINNHUB_API_KEY', 'unset');
        vi.stubEnv('COINGECKO_API_KEY', 'UNSET');
        const sources: AssetSourcePort[] = selectAssetSources(catalogConfig(), LIVE);

        const curated: AssetSourcePort[] = sources.filter((source: AssetSourcePort) => source instanceof CuratedAssetSourceDriver);
        expect(curated.map((source: AssetSourcePort) => source.source)).toEqual(['us', 'crypto']);
        expect(curated.every((source: AssetSourcePort) => !source.delistsUnseen)).toBe(true);
    });

    it('registers every live driver when everything is configured and none otherwise', () => {
        const all: AssetSourcePort[] = selectAssetSources(
            config({
                TESOURO_PRICES_CSV_URL: 'https://tesouro.example/p.csv',
                FINNHUB_API_KEY: 'a',
                COINGECKO_API_KEY: 'b'
            }),
            LIVE
        );

        expect(all).toEqual([LIVE.b3, LIVE.us, LIVE.crypto, LIVE.tesouro, LIVE.cvm_funds]);
        expect(selectAssetSources(config({}), LIVE).map((source: AssetSourcePort) => source.source)).toEqual([
            'b3',
            'us',
            'crypto',
            'cvm_funds'
        ]);
    });
});

describe('AssetSourceRegistryService', () => {
    it('finds a port by source and lists the available sources', () => {
        const registry: AssetSourceRegistryService = new AssetSourceRegistryService([LIVE.b3, LIVE.us]);

        expect(registry.portFor('b3')).toBe(LIVE.b3);
        expect(registry.portFor('crypto')).toBeNull();
        expect(registry.available()).toEqual(['b3', 'us']);
    });
});

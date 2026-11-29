import { describe, expect, it } from 'vitest';
import { buildAssetWrites } from '../domain/asset-snapshot';
import { AssetWrite } from '../domain/catalog.types';
import { SourceAsset } from '../ports/asset-source.port';
import { CuratedAssetSourceDriver, isCuratedSource } from './curated-asset-source.driver';

function bySymbol(writes: readonly AssetWrite[], symbol: string): AssetWrite | undefined {
    return writes.find((write: AssetWrite) => write.symbol === symbol);
}

describe('CuratedAssetSourceDriver', () => {
    it('declares that it never delists and serves only US and crypto', () => {
        expect(new CuratedAssetSourceDriver('us').delistsUnseen).toBe(false);
        expect(isCuratedSource('us')).toBe(true);
        expect(isCuratedSource('crypto')).toBe(true);
        expect(isCuratedSource('b3')).toBe(false);
    });

    it('classifies the US list like the live source: stocks, ETFs and REITs', async () => {
        const fetched: readonly SourceAsset[] = await new CuratedAssetSourceDriver('us').fetchAll();
        const writes: AssetWrite[] = buildAssetWrites('US', fetched);

        expect(writes).toHaveLength(fetched.length);
        expect(bySymbol(writes, 'AAPL')).toMatchObject({ externalId: 'AAPL', kind: 'stock', typeGroup: 'acoes_eua', currency: 'USD' });
        expect(bySymbol(writes, 'VOO')).toMatchObject({
            kind: 'etf',
            typeGroup: 'acoes_eua',
            suggestedClassKey: 'acoes_eua',
            dollarExposure: true
        });
        expect(bySymbol(writes, 'O')).toMatchObject({ kind: 'reit', typeGroup: 'reits', suggestedClassKey: 'reits' });
        expect(bySymbol(writes, 'VNQ')).toMatchObject({ kind: 'reit', typeGroup: 'reits' });
    });

    it('keeps the CoinGecko id as the external id of a crypto and the code as its symbol', async () => {
        const fetched: readonly SourceAsset[] = await new CuratedAssetSourceDriver('crypto').fetchAll();
        const writes: AssetWrite[] = buildAssetWrites('CRYPTO', fetched);

        expect(writes).toHaveLength(fetched.length);
        expect(bySymbol(writes, 'BTC')).toMatchObject({
            externalId: 'bitcoin',
            name: 'Bitcoin',
            typeGroup: 'cripto',
            currency: 'USD',
            rank: 1
        });
        expect(bySymbol(writes, 'ETH')).toMatchObject({ externalId: 'ethereum', rank: 2 });
    });
});

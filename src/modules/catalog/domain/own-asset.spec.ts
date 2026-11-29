import { describe, expect, it } from 'vitest';
import { AssetWrite } from './catalog.types';
import { kindFitsMarket, ownAssetWriteOf } from './own-asset';

const COMPANY: string = '0199c3a0-0000-7000-8000-00000000c0de';

describe('ownAssetWriteOf', () => {
    it('grava o ticker como symbol, o externalId com a empresa e o fornecedor de cotação do mercado', () => {
        const write: AssetWrite = ownAssetWriteOf(COMPANY, { market: 'US', symbol: 'ZZZT', name: 'Teste Corp', kind: 'stock' });

        expect(write).toMatchObject({
            market: 'US',
            externalId: `${COMPANY}:ZZZT`,
            symbol: 'ZZZT',
            name: 'Teste Corp',
            kind: 'stock',
            typeGroup: 'acoes_eua',
            suggestedClassKey: 'acoes_eua',
            dollarExposure: true,
            currency: 'USD',
            quotesProvider: 'us_equities',
            quantityDecimals: 6,
            popularRank: null,
            rank: null,
            sourceHash: null
        });
    });

    it('sugere a classe pelo tipo: REIT em reits, ETF sem classe, cripto em cripto', () => {
        expect(ownAssetWriteOf(COMPANY, { market: 'US', symbol: 'ZREIT', name: 'R', kind: 'reit' })).toMatchObject({
            typeGroup: 'reits',
            suggestedClassKey: 'reits',
            dollarExposure: true
        });
        expect(ownAssetWriteOf(COMPANY, { market: 'US', symbol: 'ZETF', name: 'E', kind: 'etf' })).toMatchObject({
            typeGroup: 'acoes_eua',
            suggestedClassKey: null,
            dollarExposure: true
        });
        expect(ownAssetWriteOf(COMPANY, { market: 'CRYPTO', symbol: 'ZCOIN', name: 'C', kind: 'crypto' })).toMatchObject({
            typeGroup: 'cripto',
            suggestedClassKey: 'cripto',
            dollarExposure: false,
            currency: 'USD',
            quotesProvider: 'coingecko',
            quantityDecimals: 8
        });
    });
});

describe('kindFitsMarket', () => {
    it('aceita ação, ETF e REIT só nos EUA e cripto só em CRYPTO', () => {
        expect(kindFitsMarket('US', 'stock')).toBe(true);
        expect(kindFitsMarket('US', 'etf')).toBe(true);
        expect(kindFitsMarket('US', 'reit')).toBe(true);
        expect(kindFitsMarket('US', 'crypto')).toBe(false);
        expect(kindFitsMarket('CRYPTO', 'crypto')).toBe(true);
        expect(kindFitsMarket('CRYPTO', 'stock')).toBe(false);
    });
});

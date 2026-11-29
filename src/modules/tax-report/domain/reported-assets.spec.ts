import { describe, expect, it } from 'vitest';
import type { CuratedEtf } from '../../catalog/services/asset-catalog.service';
import { CatalogAsset, heldElsewhereOf, IssuerFacts, linkedAssetIds, payersOf, reportedAssetOf } from './reported-assets';
import { ReportedAsset } from './tax-report.types';

function asset(id: string, extra: Partial<CatalogAsset> = {}): CatalogAsset {
    return { id, symbol: id.toUpperCase(), name: `Name ${id}`, kind: 'stock', market: 'B3', currency: 'BRL', ...extra };
}

const ETFS: Readonly<Record<string, CuratedEtf>> = {
    BOVA11: { symbol: 'BOVA11', cnpj: '10406511000161', classKey: 'acoes_br' },
    IMAB11: { symbol: 'IMAB11', cnpj: '34606480000150', classKey: 'rf_ipca' },
    ACWI11: { symbol: 'ACWI11', cnpj: '38542889000101', classKey: null }
};

const FACTS: IssuerFacts = {
    cnpjs: new Map([
        ['petr4', '33000167000101'],
        ['bdr1', '11111111000111']
    ]),
    etfOf: (symbol: string): CuratedEtf | null => ETFS[symbol] ?? null
};

describe('reportedAssetOf', () => {
    it('takes the CNPJ of stocks and FIIs from the issuer link, and of ETFs from the curated map', () => {
        const assets: CatalogAsset[] = [
            asset('petr4'),
            asset('mxrf11', { kind: 'fii' }),
            asset('bova11', { kind: 'etf' }),
            asset('imab11', { kind: 'etf' }),
            asset('acwi11', { kind: 'etf' }),
            asset('xxxx11', { kind: 'etf' }),
            asset('bdr1', { kind: 'bdr' })
        ];

        expect(
            assets.map((item: CatalogAsset) => [reportedAssetOf(item, FACTS)?.issuerCnpj, reportedAssetOf(item, FACTS)?.etfClass])
        ).toEqual([
            ['33000167000101', null],
            [null, null],
            ['10406511000161', 'variable_income'],
            ['34606480000150', 'fixed_income'],
            ['38542889000101', null],
            [null, null],
            [null, null]
        ]);
    });

    it('leaves out what the report does not cover', () => {
        expect([
            reportedAssetOf(asset('aapl', { market: 'US', currency: 'USD' }), FACTS),
            reportedAssetOf(asset('btc', { market: 'CRYPTO', kind: 'crypto' }), FACTS)
        ]).toEqual([null, null]);
    });

    it('asks the issuer link only for B3 stocks and FIIs', () => {
        expect(
            linkedAssetIds([
                asset('petr4'),
                asset('mxrf11', { kind: 'fii' }),
                asset('bova11', { kind: 'etf' }),
                asset('aapl', { market: 'US', currency: 'USD' })
            ])
        ).toEqual(['petr4', 'mxrf11']);
    });
});

describe('heldElsewhereOf', () => {
    it('lists Tesouro, funds, crypto and foreign positions still held, by name and without value', () => {
        const catalog: Map<string, CatalogAsset> = new Map(
            [
                asset('tesouro', { market: 'TESOURO', kind: 'treasury', name: 'Tesouro IPCA+ 2035' }),
                asset('fund', { market: 'CVM', kind: 'fund', name: 'Fundo X' }),
                asset('btc', { market: 'CRYPTO', kind: 'crypto', name: 'Bitcoin' }),
                asset('aapl', { market: 'US', kind: 'stock', currency: 'USD', name: 'Apple' }),
                asset('petr4')
            ].map((item: CatalogAsset): [string, CatalogAsset] => [item.id, item])
        );
        const held = (assetId: string, quantity: string = '1', holderUserId: string | null = null) => ({
            assetId,
            holderUserId,
            quantity,
            averagePrice: '1'
        });

        expect(
            heldElsewhereOf(
                [held('tesouro'), held('fund', '2', 'person'), held('btc', '0.5'), held('aapl', '0'), held('petr4'), held('missing')],
                catalog
            )
        ).toEqual([
            { holderUserId: null, label: 'Tesouro IPCA+ 2035', institution: null, reason: 'treasury' },
            { holderUserId: 'person', label: 'Fundo X', institution: null, reason: 'fund' },
            { holderUserId: null, label: 'Bitcoin', institution: null, reason: 'crypto' }
        ]);
    });
});

describe('payersOf', () => {
    it('gives every catalog asset a payer, with kind and CNPJ only for the assets this report covers', () => {
        const catalog: Map<string, CatalogAsset> = new Map([
            ['petr4', asset('petr4')],
            ['btc', asset('btc', { kind: 'crypto', market: 'CRYPTO' })]
        ]);
        const petr4: ReportedAsset | null = reportedAssetOf(asset('petr4'), FACTS);
        const reported: Map<string, ReportedAsset> = new Map(petr4 === null ? [] : [['petr4', petr4]]);

        expect([...payersOf(catalog, reported).values()]).toEqual([
            { id: 'petr4', symbol: 'PETR4', name: 'Name petr4', kind: 'stock', issuerCnpj: '33000167000101' },
            { id: 'btc', symbol: 'BTC', name: 'Name btc', kind: null, issuerCnpj: null }
        ]);
    });
});

import { describe, expect, it } from 'vitest';
import { buildBrlHoldings } from './brl-holdings';
import { BrlHoldingsSource } from './holding-groups.types';

const BASE_SOURCE: BrlHoldingsSource = {
    positions: [],
    assets: [],
    quotes: [],
    manualPrices: [],
    titles: [],
    classes: [
        { id: 'c-rf-pos', systemKey: 'rf_pos', aliasKeys: [] },
        { id: 'c-rf-pre', systemKey: 'rf_pre', aliasKeys: [] },
        { id: 'c-rf-ipca', systemKey: 'rf_ipca', aliasKeys: [] },
        { id: 'c-stocks', systemKey: 'acoes_br', aliasKeys: [] },
        { id: 'c-eua', systemKey: 'acoes_eua', aliasKeys: [] }
    ],
    assignments: [],
    usdRate: { brlPerUnit: '5.50', date: '2026-12-30', source: 'bcb-ptax' }
};

describe('buildBrlHoldings', () => {
    it('converts USD positions and titles into BRL and collapses all fixed income classes into fixed_income', () => {
        const holdings = buildBrlHoldings({
            ...BASE_SOURCE,
            assets: [
                {
                    id: 'a-voo',
                    symbol: 'VOO',
                    name: 'Vanguard S&P 500',
                    market: 'US',
                    typeGroup: 'acoes_eua',
                    suggestedClassKey: 'acoes_eua',
                    currency: 'USD',
                    quantityDecimals: 6,
                    dollarExposure: true,
                    assetKind: 'etf'
                },
                {
                    id: 'a-imab',
                    symbol: 'IMAB11',
                    name: 'It Now IMA-B',
                    market: 'B3',
                    typeGroup: 'acoes_br',
                    suggestedClassKey: 'rf_ipca',
                    currency: 'BRL',
                    quantityDecimals: 0,
                    dollarExposure: false,
                    assetKind: 'etf'
                }
            ],
            positions: [
                { id: 'p-voo', assetId: 'a-voo', quantity: '2', averagePrice: '90', isSample: false },
                { id: 'p-imab', assetId: 'a-imab', quantity: '10', averagePrice: null, isSample: false },
                { id: 'p-zero', assetId: 'a-imab', quantity: '0', averagePrice: null, isSample: false },
                { id: 'p-sample', assetId: 'a-imab', quantity: '5', averagePrice: null, isSample: true }
            ],
            quotes: [
                { assetId: 'a-voo', price: '100', currency: 'USD', priceDate: '2026-12-30', source: 'finnhub', stale: false },
                { assetId: 'a-imab', price: '100', currency: 'BRL', priceDate: '2026-12-30', source: 'brapi', stale: false }
            ],
            titles: [
                {
                    id: 't-cdb',
                    name: 'CDB Banco',
                    titleKind: 'cdb',
                    bank: 'Banco X',
                    appliedMinor: 450_000,
                    appliedAt: '2026-01-01',
                    valueMinor: 500_000,
                    currency: 'BRL',
                    asOf: '2026-12-30',
                    estimated: false,
                    matured: false,
                    indexDataMissing: false,
                    isSample: false
                },
                {
                    id: 't-bond',
                    name: 'US Bond',
                    titleKind: 'cdb',
                    bank: null,
                    appliedMinor: 95_000,
                    appliedAt: '2026-01-01',
                    valueMinor: 100_000,
                    currency: 'USD',
                    asOf: '2026-12-30',
                    estimated: false,
                    matured: false,
                    indexDataMissing: false,
                    isSample: false
                },
                {
                    id: 't-sample',
                    name: 'Sample',
                    titleKind: 'cdb',
                    bank: null,
                    appliedMinor: 900_000,
                    appliedAt: '2026-01-01',
                    valueMinor: 999_000,
                    currency: 'BRL',
                    asOf: '2026-12-30',
                    estimated: false,
                    matured: false,
                    indexDataMissing: false,
                    isSample: true
                }
            ],
            assignments: [
                { subjectType: 'position', subjectId: 'p-voo', classId: 'c-eua' },
                { subjectType: 'position', subjectId: 'p-imab', classId: 'c-rf-ipca' },
                { subjectType: 'fixed_income', subjectId: 't-cdb', classId: 'c-rf-pos' },
                { subjectType: 'fixed_income', subjectId: 't-bond', classId: 'c-rf-pre' }
            ]
        });

        expect(holdings).toHaveLength(4);
        expect(holdings.find((item) => item.id === 'p-voo')).toMatchObject({
            group: 'international',
            nativeValueMinor: 20_000,
            nativeCurrency: 'USD',
            valueMinor: 110_000,
            valueSource: 'quote',
            missingRate: false,
            snapshot: { kind: 'position', quantity: '2', averagePrice: '90' }
        });
        expect(holdings.find((item) => item.id === 'p-imab')).toMatchObject({
            group: 'fixed_income',
            valueMinor: 100_000,
            valueDate: '2026-12-30',
            snapshot: { kind: 'position', quantity: '10', averagePrice: null }
        });
        expect(holdings.find((item) => item.id === 't-cdb')).toMatchObject({
            group: 'fixed_income',
            bank: 'Banco X',
            product: 'cdb',
            valueMinor: 500_000,
            valueSource: 'curve',
            snapshot: { kind: 'fixed_income', appliedMinor: 450_000, appliedAt: '2026-01-01', currency: 'BRL' }
        });
        expect(holdings.find((item) => item.id === 't-bond')).toMatchObject({
            group: 'fixed_income',
            nativeValueMinor: 100_000,
            nativeCurrency: 'USD',
            valueMinor: 550_000,
            missingRate: false
        });
    });

    it('uses manual price with date when quote is absent and flags missingRate when USD PTAX is absent', () => {
        const holdings = buildBrlHoldings({
            ...BASE_SOURCE,
            usdRate: null,
            assets: [
                {
                    id: 'a-b3',
                    symbol: 'NOQ3',
                    name: 'No Quote',
                    market: 'B3',
                    typeGroup: 'acoes_br',
                    suggestedClassKey: 'acoes_br',
                    currency: 'BRL',
                    quantityDecimals: 0,
                    dollarExposure: false,
                    assetKind: 'stock'
                },
                {
                    id: 'a-us',
                    symbol: 'AAPL',
                    name: 'Apple',
                    market: 'US',
                    typeGroup: 'acoes_eua',
                    suggestedClassKey: 'acoes_eua',
                    currency: 'USD',
                    quantityDecimals: 6,
                    dollarExposure: true,
                    assetKind: 'stock'
                }
            ],
            positions: [
                { id: 'p-b3', assetId: 'a-b3', quantity: '10', averagePrice: null, isSample: false },
                { id: 'p-us', assetId: 'a-us', quantity: '2', averagePrice: null, isSample: false }
            ],
            quotes: [{ assetId: 'a-us', price: '200', currency: 'USD', priceDate: '2026-12-30', source: 'finnhub', stale: false }],
            manualPrices: [{ assetId: 'a-b3', price: '25.50', currency: 'BRL', priceDate: '2026-12-28', stale: false }],
            assignments: [
                { subjectType: 'position', subjectId: 'p-b3', classId: 'c-stocks' },
                { subjectType: 'position', subjectId: 'p-us', classId: 'c-eua' }
            ]
        });

        expect(holdings.find((item) => item.id === 'p-b3')).toMatchObject({
            valueMinor: 25_500,
            valueDate: '2026-12-28',
            valueSource: 'manual_price',
            missingQuote: false
        });
        expect(holdings.find((item) => item.id === 'p-us')).toMatchObject({
            nativeValueMinor: 40_000,
            valueMinor: 0,
            missingRate: true
        });
    });
});

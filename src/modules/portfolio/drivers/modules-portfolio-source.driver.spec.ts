import { describe, expect, it, vi } from 'vitest';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { IssuerDirectoryService } from '../../issuers/services/issuer-directory.service';
import { AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { FixedIncomeValuationService } from '../../fixed-income/services/fixed-income-valuation.service';
import { ExchangeRateReaderService } from '../../market-data/services/exchange-rate-reader.service';
import { QuoteReaderService } from '../../market-data/services/quote-reader.service';
import { ManualPriceReaderService } from '../../positions/services/manual-price-reader.service';
import { PositionReaderService } from '../../positions/services/position-reader.service';
import { PortfolioClassInputsService } from '../services/portfolio-class-inputs.service';
import { ModulesPortfolioSourceDriver } from './modules-portfolio-source.driver';

const CLASS_INPUTS = {
    baseCurrency: 'BRL',
    toleranceBps: 500,
    classes: [{ id: 'c1', systemKey: 'acoes_br', name: null, displayName: 'Ações Brasil', colorKey: 'c4', targetBps: 1500, sortOrder: 4 }],
    assignments: [{ subjectType: 'position', subjectId: 'p1', classId: 'c1', targetInClassBps: 0 }]
};

const PROFILE = { sector: 'financeiro', issuerGroupId: 'itau-unibanco' };

const ASSET = {
    id: 'a1',
    symbol: 'ITUB4',
    name: 'Itaú',
    market: 'B3',
    typeGroup: 'acoes_br',
    currency: 'BRL',
    quantityDecimals: 0,
    dollarExposure: false
};

function driverWith(
    positions: readonly unknown[],
    valued: readonly unknown[] = [],
    declared: readonly unknown[] = []
): {
    driver: ModulesPortfolioSourceDriver;
    listForCompany: ReturnType<typeof vi.fn>;
    valueAll: ReturnType<typeof vi.fn>;
    catalog: { findManyByIds: ReturnType<typeof vi.fn> };
    quotes: { getLatest: ReturnType<typeof vi.fn> };
    manual: { pricesFor: ReturnType<typeof vi.fn> };
} {
    const manual = {
        pricesFor: vi.fn().mockResolvedValue([{ assetId: 'a1', price: '40', currency: 'BRL', priceDate: '2026-10-10', stale: false }])
    };
    const catalog = {
        findManyByIds: vi.fn().mockResolvedValue([{ ...ASSET, externalId: 'ITUB4' }]),
        profileOf: vi.fn().mockReturnValue(PROFILE)
    };
    const quotes = {
        getLatest: vi
            .fn()
            .mockResolvedValue(
                new Map([['a1', { assetId: 'a1', price: '37.8', currency: 'BRL', priceDate: '2026-10-09', source: 'brapi', stale: false }]])
            )
    };
    const listForCompany = vi.fn().mockResolvedValue(positions);
    const valueAll = vi.fn().mockResolvedValue(valued);
    const driver: ModulesPortfolioSourceDriver = new ModulesPortfolioSourceDriver(
        { listForCompany, declaredForCompany: vi.fn().mockResolvedValue(declared) } as unknown as PositionReaderService,
        { valueAll } as unknown as FixedIncomeValuationService,
        catalog as unknown as AssetCatalogService,
        quotes as unknown as QuoteReaderService,
        {
            latest: vi.fn().mockResolvedValue({ currency: 'USD', brlPerUnit: '5.42', date: '2026-10-09', source: 'bcb-ptax' })
        } as unknown as ExchangeRateReaderService,
        { load: vi.fn().mockResolvedValue(CLASS_INPUTS) } as unknown as PortfolioClassInputsService,
        {
            resolve: vi.fn((id: string) => (id === 'banco-pan' ? { id: 'btg-pactual', groupId: 'btg-pactual' } : null))
        } as unknown as IssuerDirectoryService,
        manual as unknown as ManualPriceReaderService
    );
    return { driver, catalog, quotes, manual, listForCompany, valueAll };
}

describe('ModulesPortfolioSourceDriver', () => {
    it('gathers positions, assets, quotes, titles, classes and the PTAX in one load', async () => {
        const { driver, catalog, quotes, manual } = driverWith(
            [{ id: 'p1', assetId: 'a1', quantity: '2000.0000000000' }],
            [
                {
                    title: { id: 't1', name: 'CDB', kind: 'cdb', issuerId: 'banco-pan' },
                    valuation: {
                        status: 'index_data_missing',
                        valueMinor: 100,
                        currency: 'BRL',
                        estimated: false,
                        matured: false,
                        source: 'curve_cdi',
                        asOf: '2026-10-11'
                    }
                }
            ]
        );

        const data = await driver.load(ANY_HOLDER);

        expect(data.positions).toEqual([{ id: 'p1', assetId: 'a1', quantity: '2000' }]);
        expect(data.assets).toEqual([{ ...ASSET, ...PROFILE }]);
        expect(data.quotes).toEqual([
            { assetId: 'a1', price: '37.8', currency: 'BRL', priceDate: '2026-10-09', source: 'brapi', stale: false }
        ]);
        expect(data.titles).toEqual([
            {
                id: 't1',
                name: 'CDB',
                titleKind: 'cdb',
                issuerId: 'banco-pan',
                issuerGroupId: 'btg-pactual',
                indexDataMissing: true,
                valueMinor: 100,
                currency: 'BRL',
                estimated: false,
                matured: false,
                source: 'curve_cdi',
                asOf: '2026-10-11'
            }
        ]);
        expect(data).toMatchObject({
            baseCurrency: 'BRL',
            toleranceBps: 500,
            usdRate: { brlPerUnit: '5.42', date: '2026-10-09', source: 'bcb-ptax' }
        });
        expect(data.classes).toEqual(CLASS_INPUTS.classes);
        expect(data.assignments).toEqual(CLASS_INPUTS.assignments);
        expect(catalog.findManyByIds).toHaveBeenCalledExactlyOnceWith(['a1']);
        expect(quotes.getLatest).toHaveBeenCalledExactlyOnceWith(['a1']);
        expect(data.manualPrices).toEqual([{ assetId: 'a1', price: '40', currency: 'BRL', priceDate: '2026-10-10', stale: false }]);
        expect(manual.pricesFor).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'a1', market: 'B3' })], expect.any(String));
    });

    it('does not touch the catalog, the quotes or the entered prices when there are no positions', async () => {
        const { driver, catalog, quotes, manual } = driverWith([]);

        const data = await driver.load(ANY_HOLDER);

        expect(data.assets).toEqual([]);
        expect(data.quotes).toEqual([]);
        expect(data.manualPrices).toEqual([]);
        expect(catalog.findManyByIds).not.toHaveBeenCalled();
        expect(quotes.getLatest).not.toHaveBeenCalled();
        expect(manual.pricesFor).not.toHaveBeenCalled();
    });

    it('leaves the issuer group empty for a title without issuer or with an unknown one', async () => {
        const valuation = {
            status: 'ok',
            valueMinor: 100,
            currency: 'BRL',
            estimated: false,
            matured: false,
            source: 'curve_cdi',
            asOf: '2026-10-11'
        };
        const { driver } = driverWith(
            [],
            [
                { title: { id: 't1', name: 'CDB', kind: 'cdb', issuerId: null }, valuation },
                { title: { id: 't2', name: 'LCI', kind: 'lci', issuerId: 'banco-que-sumiu' }, valuation }
            ]
        );

        const data = await driver.load(ANY_HOLDER);

        expect(data.titles.map((title) => [title.issuerId, title.issuerGroupId])).toEqual([
            [null, null],
            ['banco-que-sumiu', null]
        ]);
    });

    it('passes the holder filter to the positions and to the fixed income valuation', async () => {
        const { driver, listForCompany, valueAll } = driverWith([]);

        await driver.load({ kind: 'all' });

        expect(listForCompany).toHaveBeenCalledWith({ kind: 'all' });
        expect(valueAll).toHaveBeenCalledWith(expect.any(Date), { kind: 'all' });
    });

    it('carries the holder of a position and of a title into the source', async () => {
        const { driver } = driverWith(
            [{ id: 'p1', assetId: 'a1', quantity: '1', isSample: false, holderUserId: 'ana' }],
            [
                {
                    title: { id: 't1', name: 'CDB', kind: 'cdb', issuerId: null, holderUserId: 'ana', isSample: false },
                    valuation: {
                        status: 'ok',
                        valueMinor: 1,
                        currency: 'BRL',
                        estimated: false,
                        matured: false,
                        source: 'curve_cdi',
                        asOf: '2026-10-11'
                    }
                }
            ]
        );

        const data = await driver.load(ANY_HOLDER);

        expect(data.positions[0]?.holderUserId).toBe('ana');
        expect(data.titles[0]?.holderUserId).toBe('ana');
    });
});

it('carrega o perfil do saldo declarado sem buscar cotações ou preço manual', async () => {
    const { driver, catalog, quotes, manual } = driverWith([], [], [{ assetId: 'a1', createdAt: new Date(), amountCents: 100000 }]);
    const data = await driver.load(ANY_HOLDER);
    expect(data.assets).toEqual([{ ...ASSET, ...PROFILE }]);
    expect(catalog.findManyByIds).toHaveBeenCalledExactlyOnceWith(['a1']);
    expect(quotes.getLatest).not.toHaveBeenCalled();
    expect(manual.pricesFor).not.toHaveBeenCalled();
});

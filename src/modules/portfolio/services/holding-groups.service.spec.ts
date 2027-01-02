import { describe, expect, it, vi } from 'vitest';
import { ClassAssignmentService } from '../../allocation/services/class-assignment.service';
import { ClassReaderService } from '../../allocation/services/class-reader.service';
import { FixedIncomeTitleReaderService } from '../../fixed-income/services/fixed-income-title-reader.service';
import { FixedIncomeValuationService } from '../../fixed-income/services/fixed-income-valuation.service';
import { PositionReaderService } from '../../positions/services/position-reader.service';
import { HoldingGroupsService } from './holding-groups.service';
import { HoldingMarketLoaderService } from './holding-market-loader.service';

const CLASSES = [
    { id: 'c-rf', systemKey: 'rf_ipca', aliasKeys: [] },
    { id: 'c-stocks', systemKey: 'acoes_br', aliasKeys: [] }
];

const IMAB_ASSET = {
    id: 'a-imab',
    symbol: 'IMAB11',
    name: 'It Now IMA-B',
    market: 'B3',
    typeGroup: 'acoes_br',
    suggestedClassKey: 'rf_ipca',
    currency: 'BRL',
    quantityDecimals: 0,
    dollarExposure: false,
    kind: 'etf'
};

const ITUB_ASSET = {
    id: 'a-itub',
    symbol: 'ITUB4',
    name: 'Itau Unibanco',
    market: 'B3',
    typeGroup: 'acoes_br',
    suggestedClassKey: 'acoes_br',
    currency: 'BRL',
    quantityDecimals: 0,
    dollarExposure: false,
    kind: 'stock'
};

describe('HoldingGroupsService', () => {
    it('loads real non-zero positions and titles valued in BRL with issuer names', async () => {
        const service = new HoldingGroupsService(
            {
                listForCompany: vi.fn().mockResolvedValue([
                    { id: 'p-imab', assetId: 'a-imab', quantity: '10', averagePrice: '95.50', isSample: false },
                    { id: 'p-zero', assetId: 'a-itub', quantity: '0', averagePrice: null, isSample: false },
                    { id: 'p-sample', assetId: 'a-itub', quantity: '5', averagePrice: null, isSample: true }
                ])
            } as unknown as PositionReaderService,
            {} as unknown as FixedIncomeTitleReaderService,
            {
                valueAll: vi.fn().mockResolvedValue([
                    {
                        title: {
                            id: 't-1',
                            name: 'CDB Banco',
                            kind: 'cdb',
                            issuerId: 'banco-a',
                            appliedMinor: 180_000,
                            appliedAt: '2026-06-01',
                            currency: 'BRL',
                            isSample: false
                        },
                        valuation: {
                            valueMinor: 200_000,
                            currency: 'BRL',
                            asOf: '2027-01-02',
                            estimated: false,
                            matured: false,
                            status: 'ok'
                        }
                    }
                ])
            } as unknown as FixedIncomeValuationService,
            {
                findAssets: vi.fn().mockResolvedValue([IMAB_ASSET]),
                loadPricing: vi.fn().mockResolvedValue({
                    quotes: [{ assetId: 'a-imab', price: '100', currency: 'BRL', priceDate: '2027-01-02', source: 'brapi', stale: false }],
                    manualPrices: []
                }),
                loadUsdRate: vi.fn().mockResolvedValue({ brlPerUnit: '5.50', date: '2027-01-02', source: 'bcb-ptax' }),
                issuerNameOf: vi.fn().mockReturnValue('Banco A')
            } as unknown as HoldingMarketLoaderService,
            { listForCompany: vi.fn().mockResolvedValue(CLASSES) } as unknown as ClassReaderService,
            {
                listForCompany: vi.fn().mockResolvedValue([
                    { subjectType: 'position', subjectId: 'p-imab', classId: 'c-rf' },
                    { subjectType: 'fixed_income', subjectId: 't-1', classId: 'c-rf' }
                ])
            } as unknown as ClassAssignmentService
        );

        const snapshot = await service.load(new Date('2027-01-02T15:00:00Z'));

        expect(snapshot.asOf).toBe('2027-01-02');
        expect(snapshot.holdings).toHaveLength(2);
        expect(snapshot.holdings[0]).toMatchObject({
            id: 'p-imab',
            group: 'fixed_income',
            valueMinor: 100_000,
            snapshot: { kind: 'position', quantity: '10', averagePrice: '95.5' }
        });
        expect(snapshot.holdings[1]).toMatchObject({
            id: 't-1',
            group: 'fixed_income',
            bank: 'Banco A',
            valueMinor: 200_000,
            snapshot: { kind: 'fixed_income', appliedMinor: 180_000, appliedAt: '2026-06-01', currency: 'BRL' }
        });
    });

    it('lists only holdings in the requested group and skips quote/curve queries when empty', async () => {
        const loadPricing = vi.fn().mockResolvedValue({
            quotes: [{ assetId: 'a-itub', price: '35', currency: 'BRL', priceDate: '2027-01-02', source: 'brapi', stale: false }],
            manualPrices: []
        });
        const valueAll = vi.fn();
        const loadUsdRate = vi.fn();
        const service = new HoldingGroupsService(
            {
                listForCompany: vi
                    .fn()
                    .mockResolvedValue([{ id: 'p-itub', assetId: 'a-itub', quantity: '10', averagePrice: null, isSample: false }])
            } as unknown as PositionReaderService,
            { listRealByHolder: vi.fn().mockResolvedValue([]) } as unknown as FixedIncomeTitleReaderService,
            { valueAll } as unknown as FixedIncomeValuationService,
            {
                findAssets: vi.fn().mockResolvedValue([ITUB_ASSET]),
                loadPricing,
                loadUsdRate,
                issuerNameOf: vi.fn().mockReturnValue(null)
            } as unknown as HoldingMarketLoaderService,
            { listForCompany: vi.fn().mockResolvedValue(CLASSES) } as unknown as ClassReaderService,
            {
                listForCompany: vi.fn().mockResolvedValue([{ subjectType: 'position', subjectId: 'p-itub', classId: 'c-stocks' }])
            } as unknown as ClassAssignmentService
        );

        await expect(service.listInGroup('crypto', new Date('2027-01-02T15:00:00Z'))).resolves.toEqual([]);
        expect(loadPricing).not.toHaveBeenCalled();

        const stocks = await service.listInGroup('stocks', new Date('2027-01-02T15:00:00Z'));

        expect(stocks).toHaveLength(1);
        expect(stocks[0]).toMatchObject({ id: 'p-itub', group: 'stocks', valueMinor: 35_000 });
        expect(valueAll).not.toHaveBeenCalled();
        expect(loadUsdRate).not.toHaveBeenCalled();
    });

    it('excludes zero-quantity positions and keeps matured non-deleted titles in listInGroup just like the snapshot', async () => {
        const service = new HoldingGroupsService(
            {
                listForCompany: vi
                    .fn()
                    .mockResolvedValue([{ id: 'p-zero', assetId: 'a-itub', quantity: '0', averagePrice: null, isSample: false }])
            } as unknown as PositionReaderService,
            {
                listRealByHolder: vi.fn().mockResolvedValue([
                    {
                        id: 't-matured',
                        name: 'CDB Vencido',
                        kind: 'cdb',
                        issuerId: 'banco-a',
                        appliedMinor: 1_000_000,
                        appliedAt: '2026-01-01',
                        currency: 'BRL',
                        isSample: false
                    }
                ])
            } as unknown as FixedIncomeTitleReaderService,
            {
                valueAll: vi.fn().mockResolvedValue([
                    {
                        title: {
                            id: 't-matured',
                            name: 'CDB Vencido',
                            kind: 'cdb',
                            issuerId: 'banco-a',
                            appliedMinor: 1_000_000,
                            appliedAt: '2026-01-01',
                            currency: 'BRL',
                            isSample: false
                        },
                        valuation: {
                            valueMinor: 1_120_000,
                            currency: 'BRL',
                            asOf: '2027-01-02',
                            estimated: false,
                            matured: true,
                            status: 'ok'
                        }
                    }
                ])
            } as unknown as FixedIncomeValuationService,
            {
                findAssets: vi.fn().mockResolvedValue([]),
                loadPricing: vi.fn().mockResolvedValue({ quotes: [], manualPrices: [] }),
                loadUsdRate: vi.fn().mockResolvedValue(null),
                issuerNameOf: vi.fn().mockReturnValue('Banco A')
            } as unknown as HoldingMarketLoaderService,
            { listForCompany: vi.fn().mockResolvedValue(CLASSES) } as unknown as ClassReaderService,
            {
                listForCompany: vi.fn().mockResolvedValue([
                    { subjectType: 'position', subjectId: 'p-zero', classId: 'c-stocks' },
                    { subjectType: 'fixed_income', subjectId: 't-matured', classId: 'c-rf' }
                ])
            } as unknown as ClassAssignmentService
        );

        await expect(service.listInGroup('stocks', new Date('2027-01-02T15:00:00Z'))).resolves.toEqual([]);
        const fixedIncome = await service.listInGroup('fixed_income', new Date('2027-01-02T15:00:00Z'));
        expect(fixedIncome).toHaveLength(1);
        expect(fixedIncome[0]).toMatchObject({ id: 't-matured', group: 'fixed_income', valueMinor: 1_120_000, matured: true });
    });

    it('lists active position and title targets with snapshots without loading quotes or curves', async () => {
        const loadPricing = vi.fn();
        const valueAll = vi.fn();
        const service = new HoldingGroupsService(
            {
                listForCompany: vi.fn().mockResolvedValue([
                    { id: 'p-imab', assetId: 'a-imab', quantity: '10.0000000000', averagePrice: '80.50000000', isSample: false },
                    { id: 'p-zero', assetId: 'a-itub', quantity: '0', averagePrice: null, isSample: false }
                ])
            } as unknown as PositionReaderService,
            {
                listRealByHolder: vi.fn().mockResolvedValue([
                    {
                        id: 't-1',
                        name: 'CDB Banco',
                        kind: 'cdb',
                        issuerId: null,
                        appliedMinor: 500_000,
                        appliedAt: '2026-05-01',
                        currency: 'BRL',
                        isSample: false
                    }
                ])
            } as unknown as FixedIncomeTitleReaderService,
            { valueAll } as unknown as FixedIncomeValuationService,
            { findAssets: vi.fn().mockResolvedValue([IMAB_ASSET]), loadPricing } as unknown as HoldingMarketLoaderService,
            { listForCompany: vi.fn().mockResolvedValue(CLASSES) } as unknown as ClassReaderService,
            {
                listForCompany: vi.fn().mockResolvedValue([
                    { subjectType: 'position', subjectId: 'p-imab', classId: 'c-rf' },
                    { subjectType: 'fixed_income', subjectId: 't-1', classId: 'c-rf' }
                ])
            } as unknown as ClassAssignmentService
        );

        const targets = await service.listTargets();

        expect(loadPricing).not.toHaveBeenCalled();
        expect(valueAll).not.toHaveBeenCalled();
        expect(targets).toEqual([
            {
                kind: 'position',
                id: 'p-imab',
                group: 'fixed_income',
                name: 'It Now IMA-B',
                symbol: 'IMAB11',
                snapshot: { kind: 'position', quantity: '10', averagePrice: '80.5' }
            },
            {
                kind: 'fixed_income',
                id: 't-1',
                group: 'fixed_income',
                name: 'CDB Banco',
                symbol: null,
                snapshot: { kind: 'fixed_income', appliedMinor: 500_000, appliedAt: '2026-05-01', currency: 'BRL' }
            }
        ]);
    });

    it('resolves position and fixed-income targets and rejects zero-quantity or missing holdings', async () => {
        const findRealPosition = vi
            .fn()
            .mockResolvedValueOnce({ id: 'p-imab', assetId: 'a-imab', quantity: '10', averagePrice: '80', isSample: false })
            .mockResolvedValueOnce({ id: 'p-zero', assetId: 'a-imab', quantity: '0', averagePrice: null, isSample: false });
        const findRealTitle = vi
            .fn()
            .mockResolvedValueOnce({
                id: 't-1',
                name: 'CDB',
                kind: 'cdb',
                appliedMinor: 1_000_000,
                appliedAt: '2026-02-01',
                currency: 'BRL',
                isSample: false
            })
            .mockResolvedValueOnce(null);
        const service = new HoldingGroupsService(
            { findRealById: findRealPosition } as unknown as PositionReaderService,
            { findRealById: findRealTitle } as unknown as FixedIncomeTitleReaderService,
            {} as unknown as FixedIncomeValuationService,
            { findAsset: vi.fn().mockResolvedValue(IMAB_ASSET) } as unknown as HoldingMarketLoaderService,
            { listForCompany: vi.fn().mockResolvedValue(CLASSES) } as unknown as ClassReaderService,
            { findClassId: vi.fn().mockResolvedValue('c-rf') } as unknown as ClassAssignmentService
        );

        await expect(service.findTarget('position', 'p-imab')).resolves.toEqual({
            kind: 'position',
            id: 'p-imab',
            group: 'fixed_income',
            name: 'It Now IMA-B',
            symbol: 'IMAB11',
            snapshot: { kind: 'position', quantity: '10', averagePrice: '80' }
        });
        await expect(service.findTarget('position', 'p-zero')).resolves.toBeNull();
        await expect(service.findTarget('fixed_income', 't-1')).resolves.toEqual({
            kind: 'fixed_income',
            id: 't-1',
            group: 'fixed_income',
            name: 'CDB',
            symbol: null,
            snapshot: { kind: 'fixed_income', appliedMinor: 1_000_000, appliedAt: '2026-02-01', currency: 'BRL' }
        });
        await expect(service.findTarget('fixed_income', 'missing')).resolves.toBeNull();
    });
});

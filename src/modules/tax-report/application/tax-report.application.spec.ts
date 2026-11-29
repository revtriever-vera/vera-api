import { describe, expect, it, vi } from 'vitest';
import { ANY_HOLDER, HolderFilter } from '../../../shared/holder/holder-filter';
import { AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { InvestmentOperationsReaderService, LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import { PositionHistoryService } from '../../positions/services/position-history.service';
import { PositionReaderService } from '../../positions/services/position-reader.service';
import { TaxReport } from '../domain/tax-report.types';
import { TaxReportClockPort } from '../ports/tax-report-clock.port';
import { TaxReportLogService } from '../services/tax-report-log.service';
import { TaxReportApplication } from './tax-report.application';

const NOW: Date = new Date('2026-11-28T15:00:00Z');

function buy(assetId: string, tradeDate: string, holderUserId: string | null = null): LedgerOperation {
    return {
        id: `${assetId}-${tradeDate}`,
        assetId,
        holderUserId,
        kind: 'buy',
        incomeKind: null,
        tradeDate,
        settlementDate: null,
        lineNumber: 1,
        quantity: '10',
        unitPrice: '20',
        grossMinor: 20000,
        feesMinor: 0,
        withheldTaxMinor: null,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: true
    };
}

function asset(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { id, symbol: id.toUpperCase(), name: id, kind: 'stock', market: 'B3', currency: 'BRL', ...extra };
}

interface Setup {
    readonly application: TaxReportApplication;
    readonly built: ReturnType<typeof vi.fn>;
    readonly todayInCompany: ReturnType<typeof vi.fn>;
    readonly findManyByIds: ReturnType<typeof vi.fn>;
    readonly issuerCnpjs: ReturnType<typeof vi.fn>;
    readonly fixedIncomeTitles: ReturnType<typeof vi.fn>;
}

function setup(
    ledger: LedgerOperation[],
    positions: Record<string, unknown>[],
    assets: Record<string, unknown>[],
    titles: Record<string, unknown>[] = []
): Setup {
    const built: ReturnType<typeof vi.fn> = vi.fn();
    const todayInCompany: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue('2026-11-28');
    const findManyByIds: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(assets);
    const clock: TaxReportClockPort = { now: (): Date => NOW };
    const issuerCnpjs: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(new Map([['petr4', '33000167000101']]));
    const fixedIncomeTitles: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(titles);
    const curatedEtfOf = (symbol: string): Record<string, unknown> | null =>
        symbol === 'BOVA11' ? { symbol, cnpj: '10406511000161', classKey: 'acoes_br' } : null;
    const application: TaxReportApplication = new TaxReportApplication(
        { ledger: vi.fn().mockResolvedValue(ledger) } as unknown as InvestmentOperationsReaderService,
        { listForCompany: vi.fn().mockResolvedValue(positions) } as unknown as PositionReaderService,
        new PositionHistoryService(),
        { findManyByIds, curatedEtfOf } as unknown as AssetCatalogService,
        { todayInCompany } as unknown as CompanyTimezoneService,
        clock,
        { issuerCnpjs, fixedIncomeTitles },
        { built } as unknown as TaxReportLogService
    );
    return { application, built, todayInCompany, findManyByIds, issuerCnpjs, fixedIncomeTitles };
}

describe('TaxReportApplication', () => {
    it('answers an account without operations and positions with no holder, for the current year only', async () => {
        const { application, todayInCompany, findManyByIds } = setup([], [], []);

        await expect(application.report(2026, ANY_HOLDER)).resolves.toEqual({
            year: 2026,
            partial: true,
            minYear: 2026,
            maxYear: 2026,
            codesFrom: { exercise: 2026, checkedOn: '2026-11-28', declarationExercise: 2027 },
            holders: []
        });
        await expect(application.report(2025, ANY_HOLDER)).rejects.toMatchObject({
            code: 'tax_report.year_out_of_range',
            status: 400,
            meta: { year: 2025, minYear: 2026, maxYear: 2026 }
        });
        expect(todayInCompany).toHaveBeenCalledWith(NOW);
        expect(findManyByIds).not.toHaveBeenCalled();
    });

    it('accepts from the year of the first operation of the account, whatever the holder filter', async () => {
        const { application } = setup([buy('petr4', '2024-03-10', 'person-b')], [], [asset('petr4')]);
        const onlyA: HolderFilter = { kind: 'person', userId: 'person-a' };

        await expect(application.report(2024, onlyA)).resolves.toMatchObject({
            year: 2024,
            partial: false,
            minYear: 2024,
            maxYear: 2026,
            holders: []
        });
        await expect(application.report(2023, onlyA)).rejects.toMatchObject({ code: 'tax_report.year_out_of_range' });
        await expect(application.report(2027, onlyA)).rejects.toMatchObject({ code: 'tax_report.year_out_of_range' });
    });

    it('keeps only the holder asked for, B3 stocks, FIIs, ETFs and BDRs in BRL, and never example data', async () => {
        const ledger: LedgerOperation[] = [
            buy('petr4', '2025-01-02', 'person-a'),
            buy('petr4', '2025-01-02', 'person-b'),
            buy('aapl', '2025-01-02', 'person-a'),
            buy('btc', '2025-01-02', 'person-a')
        ];
        const positions: Record<string, unknown>[] = [
            { assetId: 'petr4', holderUserId: 'person-a', quantity: '10', averagePrice: '20', isSample: false },
            { assetId: 'itub4', holderUserId: 'person-a', quantity: '5', averagePrice: '30', isSample: true }
        ];
        const assets: Record<string, unknown>[] = [
            asset('petr4'),
            asset('itub4'),
            asset('aapl', { market: 'US', currency: 'USD' }),
            asset('btc', { market: 'CRYPTO', kind: 'crypto' })
        ];
        const { application, built, findManyByIds } = setup(ledger, positions, assets);

        const result: TaxReport = await application.report(2025, { kind: 'person', userId: 'person-a' });

        expect(result.holders).toHaveLength(1);
        expect(result.holders[0]).toMatchObject({ holderUserId: 'person-a', assets: [{ assetId: 'petr4', status: 'verified' }] });
        expect(findManyByIds).toHaveBeenCalledWith(['petr4', 'aapl', 'btc']);
        expect(built).toHaveBeenCalledWith(expect.objectContaining({ year: 2025, holders: 1, assets: 1, verified: 1, operations: 4 }));
    });

    it('adds the code, the CNPJ and the description, and what to fetch from the statements', async () => {
        const ledger: LedgerOperation[] = [buy('petr4', '2025-01-02'), buy('bova11', '2025-01-02')];
        const positions: Record<string, unknown>[] = [
            { assetId: 'petr4', holderUserId: null, quantity: '10', averagePrice: '20', isSample: false },
            { assetId: 'bova11', holderUserId: null, quantity: '10', averagePrice: '20', isSample: false },
            { assetId: 'btc', holderUserId: null, quantity: '0.1', averagePrice: '300000', isSample: false }
        ];
        const assets: Record<string, unknown>[] = [
            asset('petr4', { name: 'Petrobras' }),
            asset('bova11', { kind: 'etf', symbol: 'BOVA11' }),
            asset('btc', { market: 'CRYPTO', kind: 'crypto', name: 'Bitcoin' })
        ];
        const titles: Record<string, unknown>[] = [
            { holderUserId: null, label: 'CDB Banco X', institution: 'Banco X', reason: 'fixed_income' }
        ];
        const { application, issuerCnpjs, fixedIncomeTitles } = setup(ledger, positions, assets, titles);

        const result: TaxReport = await application.report(2025, ANY_HOLDER);

        expect(result.codesFrom).toEqual({ exercise: 2026, checkedOn: '2026-11-28', declarationExercise: 2026 });
        expect(result.holders[0]?.assets.map((item) => [item.symbol, item.group, item.code, item.issuerCnpj, item.description])).toEqual([
            [
                'BOVA11',
                '07',
                '06',
                '10406511000161',
                '10 cotas de bova11 (BOVA11), CNPJ 10.406.511/0001-61, custo médio de R$ 20,00 por unidade.'
            ],
            [
                'PETR4',
                '03',
                '01',
                '33000167000101',
                '10 ações de Petrobras (PETR4), CNPJ 33.000.167/0001-01, custo médio de R$ 20,00 por unidade.'
            ]
        ]);
        expect(result.holders[0]?.fromStatements).toEqual([
            { label: 'Bitcoin', institution: null, reason: 'crypto' },
            { label: 'CDB Banco X', institution: 'Banco X', reason: 'fixed_income' }
        ]);
        expect(issuerCnpjs).toHaveBeenCalledWith(['petr4']);
        expect(fixedIncomeTitles).toHaveBeenCalledWith(ANY_HOLDER);
    });
});

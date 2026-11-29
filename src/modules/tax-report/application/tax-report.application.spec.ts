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
}

function setup(ledger: LedgerOperation[], positions: Record<string, unknown>[], assets: Record<string, unknown>[]): Setup {
    const built: ReturnType<typeof vi.fn> = vi.fn();
    const todayInCompany: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue('2026-11-28');
    const findManyByIds: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(assets);
    const clock: TaxReportClockPort = { now: (): Date => NOW };
    const application: TaxReportApplication = new TaxReportApplication(
        { ledger: vi.fn().mockResolvedValue(ledger) } as unknown as InvestmentOperationsReaderService,
        { listForCompany: vi.fn().mockResolvedValue(positions) } as unknown as PositionReaderService,
        new PositionHistoryService(),
        { findManyByIds } as unknown as AssetCatalogService,
        { todayInCompany } as unknown as CompanyTimezoneService,
        clock,
        { built } as unknown as TaxReportLogService
    );
    return { application, built, todayInCompany, findManyByIds };
}

describe('TaxReportApplication', () => {
    it('answers an account without operations and positions with no holder, for the current year only', async () => {
        const { application, todayInCompany, findManyByIds } = setup([], [], []);

        await expect(application.report(2026, ANY_HOLDER)).resolves.toEqual({ year: 2026, partial: true, holders: [] });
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

        await expect(application.report(2024, onlyA)).resolves.toEqual({ year: 2024, partial: false, holders: [] });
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
});

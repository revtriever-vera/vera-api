import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { FixedIncomeCompaniesService } from '../../fixed-income/services/fixed-income-companies.service';
import { PortfolioSnapshotService } from '../../portfolio/services/portfolio-snapshot.service';
import { PositionReaderService } from '../../positions/services/position-reader.service';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import { PortfolioMonthlySnapshotDomain } from '../domain/portfolio-monthly-snapshot.domain';
import { PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';
import { PortfolioWatchSnapshotApplication } from './portfolio-watch-snapshot.application';

const NOW: Date = new Date('2026-12-01T07:00:00Z');

function build(holdings: unknown[]) {
    ContextHolder.set({
        get: () => ({}),
        run: (_context: unknown, fn: () => Promise<unknown>) => fn()
    } as unknown as AppContext);
    const requestMonthlySnapshot = vi.fn().mockResolvedValue(undefined);
    const snapshotSaved = vi.fn();
    const saveMonth = vi.fn().mockResolvedValue(undefined);
    const markQueued = vi.fn().mockResolvedValue(undefined);
    const requestHistoryRebuild = vi.fn().mockResolvedValue(undefined);
    const snapshotSkippedOutOfDay = vi.fn();
    const application = new PortfolioWatchSnapshotApplication(
        { companyIdsWithRealPositions: vi.fn().mockResolvedValue(['c1', 'c2']) } as unknown as PositionReaderService,
        { companyIdsWithRealTitles: vi.fn().mockResolvedValue(['c2', 'c3']) } as unknown as FixedIncomeCompaniesService,
        { build: vi.fn().mockResolvedValue({ baseCurrency: 'BRL', holdings }) } as unknown as PortfolioSnapshotService,
        { saveMonth } as unknown as PortfolioMonthlySnapshotDomain,
        { markQueued } as unknown as PortfolioHistoryRebuildDomain,
        { requestMonthlySnapshot, requestHistoryRebuild } as unknown as PortfolioWatchPublisherService,
        { snapshotFanOut: vi.fn(), snapshotSaved, snapshotSkippedOutOfDay } as unknown as PortfolioWatchLogService
    );
    return { application, requestMonthlySnapshot, saveMonth, snapshotSaved, markQueued, requestHistoryRebuild, snapshotSkippedOutOfDay };
}

describe('PortfolioWatchSnapshotApplication', () => {
    it('a varredura pede uma foto por conta com posição ou título, sem repetir, com o mês', async () => {
        const { application, requestMonthlySnapshot } = build([]);

        const total: number = await application.fanOutMonthly(NOW);

        expect(total).toBe(3);
        expect(requestMonthlySnapshot.mock.calls).toEqual([
            ['c1', '2026-12'],
            ['c2', '2026-12'],
            ['c3', '2026-12']
        ]);
    });

    it('grava a foto do mês da conta', async () => {
        const { application, saveMonth } = build([
            {
                kind: 'position',
                id: 'p',
                assetId: 'a1',
                classId: 'k',
                quantity: '1',
                unitPrice: '2',
                priceDate: '2026-12-01',
                valueMinor: 200,
                isSample: false,
                isZeroQuantity: false
            }
        ]);

        expect(await application.snapshotCompany('c1', '2026-12', NOW)).toBe(1);
        expect(saveMonth).toHaveBeenCalledWith('2026-12', [expect.objectContaining({ assetId: 'a1', valueMinor: 200 })]);
    });

    it('carteira vazia não grava', async () => {
        const { application, saveMonth } = build([]);

        expect(await application.snapshotCompany('c1', '2026-12', NOW)).toBe(0);
        expect(saveMonth).not.toHaveBeenCalled();
    });

    it('grava a foto com o ativo sem cotação como missing e valor 0, e o log conta quantos ficaram sem preço', async () => {
        const holding = (id: string, missingQuote: boolean) => ({
            kind: 'position',
            id,
            assetId: id,
            classId: 'k',
            quantity: '1',
            unitPrice: missingQuote ? null : '2',
            priceDate: null,
            valueMinor: 200,
            missingQuote,
            isSample: false,
            isZeroQuantity: false
        });
        const { application, saveMonth, snapshotSaved } = build([holding('a1', false), holding('a2', true)]);

        expect(await application.snapshotCompany('c1', '2026-12', NOW)).toBe(2);
        expect(saveMonth).toHaveBeenCalledWith('2026-12', [
            expect.objectContaining({ assetId: 'a1', valueMinor: 200, source: 'live', priceQuality: 'exact', notClosing: false }),
            expect.objectContaining({ assetId: 'a2', valueMinor: 0, source: 'live', priceQuality: 'missing', notClosing: false })
        ]);
        expect(snapshotSaved).toHaveBeenCalledWith('2026-12', 2, 1);
    });

    describe('a foto live só sai no dia 1 do mês pedido', () => {
        const HOLDING = {
            kind: 'position',
            id: 'p',
            assetId: 'a1',
            classId: 'k',
            quantity: '1',
            unitPrice: '2',
            priceDate: '2026-11-28',
            valueMinor: 200,
            isSample: false,
            isZeroQuantity: false
        };
        const DAY_28: Date = new Date('2026-11-28T23:30:00Z');

        it('no dia 28 não grava a foto e pede a reconstrução da conta', async () => {
            const { application, saveMonth, markQueued, requestHistoryRebuild, snapshotSkippedOutOfDay } = build([HOLDING]);

            expect(await application.snapshotCompany('c1', '2026-11', DAY_28)).toBe(0);
            expect(saveMonth).not.toHaveBeenCalled();
            expect(markQueued).toHaveBeenCalledWith(DAY_28);
            expect(requestHistoryRebuild).toHaveBeenCalledWith('c1');
            expect(snapshotSkippedOutOfDay).toHaveBeenCalledWith('2026-11-28', '2026-11');
        });

        it('um job atrasado, com o mês de outro mês, não grava mesmo no dia 1', async () => {
            const { application, saveMonth, requestHistoryRebuild } = build([HOLDING]);

            expect(await application.snapshotCompany('c1', '2026-11', NOW)).toBe(0);
            expect(saveMonth).not.toHaveBeenCalled();
            expect(requestHistoryRebuild).toHaveBeenCalledWith('c1');
        });

        it('um job antigo, sem mês no payload, grava no dia 1', async () => {
            const { application, saveMonth } = build([HOLDING]);

            expect(await application.snapshotCompany('c1', null, NOW)).toBe(1);
            expect(saveMonth).toHaveBeenCalledWith('2026-12', [expect.objectContaining({ assetId: 'a1' })]);
        });

        it('um job antigo, sem mês no payload, fora do dia 1 não grava', async () => {
            const { application, saveMonth, requestHistoryRebuild } = build([HOLDING]);

            expect(await application.snapshotCompany('c1', null, DAY_28)).toBe(0);
            expect(saveMonth).not.toHaveBeenCalled();
            expect(requestHistoryRebuild).toHaveBeenCalledWith('c1');
        });

        it('o dia 1 é o de Brasília: 02:59 UTC do dia 1 ainda é o último dia do mês anterior', async () => {
            const { application, saveMonth } = build([HOLDING]);

            expect(await application.snapshotCompany('c1', '2026-12', new Date('2026-12-01T02:59:00Z'))).toBe(0);
            expect(saveMonth).not.toHaveBeenCalled();
        });
    });
});

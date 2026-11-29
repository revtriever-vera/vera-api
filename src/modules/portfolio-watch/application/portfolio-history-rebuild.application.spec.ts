import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import { PortfolioMonthlySnapshotDomain } from '../domain/portfolio-monthly-snapshot.domain';
import { MonthlySnapshotEntry } from '../domain/portfolio-watch.types';
import { HistorySourceData } from '../ports/history-source.port';
import { PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchMetricsService } from '../services/portfolio-watch-metrics.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';
import { PortfolioHistoryRebuildApplication } from './portfolio-history-rebuild.application';

const NOW: Date = new Date('2026-11-28T15:00:00Z');

const DATA: HistorySourceData = {
    baseCurrency: 'BRL',
    positions: [{ id: 'pos-1', assetId: 'petr4', holderUserId: null, quantity: '200', averagePrice: null, createdOn: '2026-11-28' }],
    operations: [
        {
            assetId: 'petr4',
            holderUserId: null,
            kind: 'buy',
            tradeDate: '2026-08-10',
            lineNumber: 1,
            quantity: '200',
            unitPrice: '36.1',
            countsForQuantity: true
        },
        {
            assetId: 'petr4',
            holderUserId: null,
            kind: 'sell',
            tradeDate: '2026-09-10',
            lineNumber: 1,
            quantity: '50',
            unitPrice: '0',
            countsForQuantity: false
        }
    ],
    assets: new Map([['petr4', { id: 'petr4', currency: 'BRL', market: 'B3' }]]),
    titles: [],
    classByPosition: new Map([['pos-1', 'acoes']]),
    classByTitle: new Map()
};

function build(ready: boolean, data: HistorySourceData = DATA) {
    ContextHolder.set({ get: () => ({}), run: (_context: unknown, fn: () => Promise<unknown>) => fn() } as unknown as AppContext);
    const source = {
        load: vi.fn().mockResolvedValue(data),
        closes: vi.fn().mockResolvedValue(new Map([['petr4', new Map([['2026-10-31', { price: '38', priceDate: '2026-10-31' }]])]])),
        rates: vi.fn().mockResolvedValue(new Map())
    };
    const snapshots = {
        replaceHistory: vi
            .fn()
            .mockImplementation(async (byMonth: Map<string, MonthlySnapshotEntry[]>) => Promise.resolve([...byMonth.keys()])),
        reportPrices: vi.fn().mockResolvedValue(new Map())
    };
    const rebuilds = {
        markQueued: vi.fn().mockResolvedValue(undefined),
        markRunning: vi.fn().mockResolvedValue(undefined),
        markReady: vi.fn().mockResolvedValue(ready),
        markFailed: vi.fn().mockResolvedValue(undefined)
    };
    const publisher = {
        requestHistoryRebuild: vi.fn().mockResolvedValue(undefined),
        requestHistoryFollowUp: vi.fn().mockResolvedValue(undefined)
    };
    const logs = {
        historyQueued: vi.fn(),
        historyStarted: vi.fn(),
        historyFinished: vi.fn(),
        historyNotClosing: vi.fn(),
        historyFailed: vi.fn()
    };
    const metrics = { historyNotClosing: vi.fn(), historyRebuilt: vi.fn() };
    const application: PortfolioHistoryRebuildApplication = new PortfolioHistoryRebuildApplication(
        source,
        snapshots as unknown as PortfolioMonthlySnapshotDomain,
        rebuilds as unknown as PortfolioHistoryRebuildDomain,
        publisher as unknown as PortfolioWatchPublisherService,
        logs as unknown as PortfolioWatchLogService,
        metrics as unknown as PortfolioWatchMetricsService
    );
    return { application, source, snapshots, rebuilds, publisher, logs, metrics };
}

describe('PortfolioHistoryRebuildApplication', () => {
    it('agendar marca a conta como na fila e pede o job com atraso', async () => {
        const doubles = build(true);

        await doubles.application.schedule('c1');

        expect(doubles.rebuilds.markQueued).toHaveBeenCalledTimes(1);
        expect(doubles.publisher.requestHistoryRebuild).toHaveBeenCalledWith('c1');
    });

    it('reconstrói do mês seguinte à primeira operação até a chave do mês corrente e marca pronta', async () => {
        const doubles = build(true);

        const written: number = await doubles.application.rebuild('c1', NOW);

        expect(doubles.source.load).toHaveBeenCalledWith('2026-10-31');
        const byMonth: Map<string, MonthlySnapshotEntry[]> = doubles.snapshots.replaceHistory.mock.calls[0]?.[0] as Map<
            string,
            MonthlySnapshotEntry[]
        >;
        expect([...byMonth.keys()]).toEqual(['2026-09', '2026-10', '2026-11']);
        expect(byMonth.get('2026-11')?.[0]).toMatchObject({ quantity: '200', price: '38', priceQuality: 'exact', valueMinor: 760_000 });
        expect(written).toBe(3);
        expect(doubles.source.rates).not.toHaveBeenCalled();
        expect(doubles.publisher.requestHistoryFollowUp).not.toHaveBeenCalled();
        expect(doubles.metrics.historyRebuilt).toHaveBeenCalledWith('ready');
        expect(doubles.logs.historyFinished).toHaveBeenCalledWith(
            expect.objectContaining({ months: 3, estimated: 2, missing: 0, notClosing: 0 })
        );
    });

    it('um pedido que chegou durante a rodada dispara outra rodada em vez de se perder', async () => {
        const doubles = build(false);

        await doubles.application.rebuild('c1', NOW);

        expect(doubles.publisher.requestHistoryFollowUp).toHaveBeenCalledWith('c1', expect.any(Date));
        expect(doubles.metrics.historyRebuilt).toHaveBeenCalledWith('follow_up');
    });

    it('a venda sem compra vira log e contador de quem não fecha', async () => {
        const broken: HistorySourceData = {
            ...DATA,
            positions: [{ ...DATA.positions[0]!, quantity: '0' }],
            operations: [{ ...DATA.operations[0]!, kind: 'sell', quantity: '10' }]
        };
        const doubles = build(true, broken);

        await doubles.application.rebuild('c1', NOW);

        expect(doubles.logs.historyNotClosing).toHaveBeenCalledWith('petr4', 3);
        expect(doubles.metrics.historyNotClosing).toHaveBeenCalledWith(3);
    });

    it('esgotar as tentativas marca a reconstrução como falha', async () => {
        const doubles = build(true);

        await doubles.application.fail('c1', new Error('boom'));

        expect(doubles.rebuilds.markFailed).toHaveBeenCalledTimes(1);
        expect(doubles.metrics.historyRebuilt).toHaveBeenCalledWith('failed');
    });
});

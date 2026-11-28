import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { HistoryRebuildView } from '../domain/history-rebuild.types';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import { PortfolioMonthlySnapshotDomain } from '../domain/portfolio-monthly-snapshot.domain';
import { MonthlySnapshotEntry } from '../domain/portfolio-watch.types';
import { EvolutionSourceData } from '../ports/evolution-source.port';
import { PortfolioEvolutionReaderService } from '../services/portfolio-evolution-reader.service';
import { PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';
import { PortfolioEvolutionApplication } from './portfolio-evolution.application';

const NOW: Date = new Date('2026-11-28T15:00:00Z');
const CLASS_ID: string = '0199b5b8-1c2d-7000-8000-000000000021';

const OVERVIEW: PortfolioSnapshot = {
    baseCurrency: 'BRL',
    classes: [{ classId: CLASS_ID, systemKey: 'acoes_br', name: null, displayName: 'Ações', colorKey: 'c1', sortOrder: 1 }],
    holdings: [
        {
            kind: 'position',
            id: 'pos-1',
            assetId: 'petr4',
            classId: CLASS_ID,
            valueMinor: 11_000,
            nativeCurrency: 'BRL',
            missingQuote: false,
            missingRate: false,
            estimated: false,
            matured: false,
            isSample: false
        }
    ]
} as unknown as PortfolioSnapshot;

const DATA: EvolutionSourceData = {
    overview: OVERVIEW,
    positions: [{ id: 'pos-1', assetId: 'petr4', holderUserId: null, quantity: '1', averagePrice: null, createdOn: '2026-11-01' }],
    quantityOperations: [],
    cashOperations: [],
    titles: []
};

const IDLE: HistoryRebuildView = { status: 'idle', building: false, requestedAt: null, finishedAt: null, monthsWritten: 0 };

function entry(valueMinor: number): MonthlySnapshotEntry {
    return {
        assetId: 'petr4',
        holdingKind: 'position',
        classId: CLASS_ID,
        quantity: '1',
        price: '100',
        priceDate: '2026-10-31',
        valueMinor,
        currency: 'BRL',
        source: 'live',
        priceQuality: 'exact',
        notClosing: false
    };
}

function build(data: EvolutionSourceData, rebuild: HistoryRebuildView, history: Map<string, MonthlySnapshotEntry[]> = new Map()) {
    const publisher = { requestHistoryRebuild: vi.fn().mockResolvedValue(undefined) };
    const rebuilds = { view: vi.fn().mockResolvedValue(rebuild), markQueued: vi.fn().mockResolvedValue(undefined) };
    const logs = { evolutionRead: vi.fn(), historyQueued: vi.fn() };
    const reader: PortfolioEvolutionReaderService = new PortfolioEvolutionReaderService(
        { load: vi.fn().mockResolvedValue(data), rates: vi.fn().mockResolvedValue(new Map()) },
        { history: vi.fn().mockResolvedValue(history) } as unknown as PortfolioMonthlySnapshotDomain,
        rebuilds as unknown as PortfolioHistoryRebuildDomain,
        { datedPaidBetween: vi.fn().mockResolvedValue([]) } as unknown as PortfolioIncomeLedgerDomain
    );
    const application: PortfolioEvolutionApplication = new PortfolioEvolutionApplication(
        reader,
        rebuilds as unknown as PortfolioHistoryRebuildDomain,
        publisher as unknown as PortfolioWatchPublisherService,
        { get: () => ({ requestId: 'r', companyId: 'company-1', locale: 'pt-BR' }) } as unknown as AppContext,
        logs as unknown as PortfolioWatchLogService
    );
    return { application, publisher, rebuilds, logs };
}

describe('PortfolioEvolutionApplication', () => {
    it('conta sem posição, sem título e sem foto responde empty com points vazio, sem pedir reconstrução', async () => {
        const { application, publisher } = build({ ...DATA, positions: [], overview: { ...OVERVIEW, holdings: [] } }, IDLE);

        const response = await application.read({}, NOW);

        expect(response).toMatchObject({ status: 'empty', points: [], period: null, ranking: [], firstContribution: null });
        expect(publisher.requestHistoryRebuild).not.toHaveBeenCalled();
    });

    it('com a reconstrução idle a leitura pede a reconstrução da conta e responde building', async () => {
        const { application, publisher, rebuilds, logs } = build(DATA, IDLE);

        const response = await application.read({}, NOW);

        expect(response.status).toBe('building');
        expect(publisher.requestHistoryRebuild).toHaveBeenCalledWith('company-1');
        expect(rebuilds.markQueued).toHaveBeenCalledWith(NOW);
        expect(publisher.requestHistoryRebuild.mock.invocationCallOrder[0]).toBeLessThan(
            rebuilds.markQueued.mock.invocationCallOrder[0] ?? 0
        );
        expect(logs.evolutionRead).toHaveBeenCalledWith(expect.objectContaining({ status: 'building', rebuildRequested: true }));
        expect(response.points.at(-1)).toMatchObject({ kind: 'today', totalMinor: 11_000 });
    });

    it('com a reconstrução na fila responde building sem pedir outra; pronta responde ready', async () => {
        const queued = build(DATA, { ...IDLE, status: 'queued', building: true });
        expect((await queued.application.read({}, NOW)).status).toBe('building');
        expect(queued.publisher.requestHistoryRebuild).not.toHaveBeenCalled();

        const ready = build(DATA, { ...IDLE, status: 'ready' }, new Map([['2026-11', [entry(10_000)]]]));
        const response = await ready.application.read({ from: '2026-11' }, NOW);
        expect(response.status).toBe('ready');
        expect(response.points.map((point) => [point.kind, point.totalMinor])).toEqual([
            ['month', 10_000],
            ['today', 11_000]
        ]);
        expect(response.period).toMatchObject({ startMinor: 10_000, endMinor: 11_000, appreciationMinor: 1_000 });
    });
});

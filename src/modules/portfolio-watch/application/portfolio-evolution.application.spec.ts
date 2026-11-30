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
import { SimulationSourceData } from '../domain/simulation.types';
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
            quantity: '1',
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

const WEEKS: string[] = ['2026-11-13', '2026-11-20'];

const OPERATION: EvolutionSourceData['quantityOperations'][number] = {
    assetId: 'petr4',
    holderUserId: null,
    kind: 'buy',
    tradeDate: '2026-10-01',
    lineNumber: 1,
    quantity: '1',
    unitPrice: '100',
    countsForQuantity: true
};

function sourceData(overrides: Partial<SimulationSourceData> = {}): SimulationSourceData {
    return {
        weeks: WEEKS,
        closes: WEEKS.map((week: string, index: number) => ({
            assetId: 'petr4',
            periodEnd: week,
            price: String(100 + index * 5),
            adjustedPrice: null,
            currency: 'BRL',
            missed: false
        })),
        pending: [],
        freeHistory: new Set<string>(['petr4']),
        rates: new Map(),
        factors: new Map(),
        ...overrides
    };
}

function simulationSource(data: SimulationSourceData = sourceData({ weeks: [] })): {
    weekEnds: ReturnType<typeof vi.fn>;
    load: ReturnType<typeof vi.fn>;
} {
    return { weekEnds: vi.fn().mockReturnValue(data.weeks), load: vi.fn().mockResolvedValue(data) };
}

function build(
    data: EvolutionSourceData,
    rebuild: HistoryRebuildView,
    history: Map<string, MonthlySnapshotEntry[]> = new Map(),
    simulations: ReturnType<typeof simulationSource> = simulationSource()
) {
    const publisher = {
        requestHistoryRebuild: vi.fn().mockResolvedValue(undefined),
        requestMissingSimulationPrices: vi.fn().mockResolvedValue(undefined)
    };
    const rebuilds = { view: vi.fn().mockResolvedValue(rebuild), markQueued: vi.fn().mockResolvedValue(undefined) };
    const logs = { evolutionRead: vi.fn(), historyQueued: vi.fn(), simulationRead: vi.fn(), simulationPricesQueued: vi.fn() };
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
        logs as unknown as PortfolioWatchLogService,
        simulations
    );
    return { application, publisher, rebuilds, logs, simulations };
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

    it('a simulação vem à parte: period, ranking e firstContribution são os mesmos com e sem ela', async () => {
        const ready: HistoryRebuildView = { ...IDLE, status: 'ready' };
        const history: Map<string, MonthlySnapshotEntry[]> = new Map([['2026-11', [entry(10_000)]]]);
        const withSimulation = await build(DATA, ready, history, simulationSource(sourceData())).application.read({}, NOW);
        const without = await build(DATA, ready, history).application.read({}, NOW);

        expect(withSimulation.simulation).toMatchObject({
            status: 'ready',
            fromDate: '2026-11-13',
            toDate: '2026-11-28',
            coverageBps: 10000
        });
        expect(withSimulation.simulation?.points.map((point) => [point.kind, point.date, point.totalMinor])).toEqual([
            ['week', '2026-11-13', 10_000],
            ['week', '2026-11-20', 10_500],
            ['today', '2026-11-28', 11_000]
        ]);
        expect(without.simulation).toBeNull();
        expect(withSimulation.period).toEqual(without.period);
        expect(withSimulation.ranking).toEqual(without.ranking);
        expect(withSimulation.firstContribution).toEqual(without.firstContribution);
        expect(withSimulation.points).toEqual(without.points);
    });

    it('com operações importadas, ou com 3 meses reais mesmo que o from corte dois deles, não há simulação', async () => {
        const ready: HistoryRebuildView = { ...IDLE, status: 'ready' };
        const imported = build({ ...DATA, quantityOperations: [OPERATION] }, ready, new Map(), simulationSource(sourceData()));
        const threeMonths: Map<string, MonthlySnapshotEntry[]> = new Map([
            ['2026-09', [entry(9_000)]],
            ['2026-10', [entry(9_500)]],
            ['2026-11', [entry(10_000)]]
        ]);
        const grown = build(DATA, ready, threeMonths, simulationSource(sourceData()));

        expect((await imported.application.read({}, NOW)).simulation).toBeNull();
        const cut = await grown.application.read({ from: '2026-11' }, NOW);
        expect(cut.points.filter((point) => point.kind === 'month')).toHaveLength(1);
        expect(cut.simulation).toBeNull();
        expect(imported.simulations.load).not.toHaveBeenCalled();
        expect(grown.simulations.load).not.toHaveBeenCalled();
    });

    it('a leitura com semana faltando pede a busca uma vez, e não chama fonte nenhuma', async () => {
        const rig = build(
            DATA,
            { ...IDLE, status: 'ready' },
            new Map(),
            simulationSource(sourceData({ pending: [{ assetId: 'petr4', periodEnd: '2026-11-13' }] }))
        );

        const response = await rig.application.read({}, NOW);

        expect(response.simulation).toMatchObject({ status: 'building' });
        expect(rig.publisher.requestMissingSimulationPrices).toHaveBeenCalledTimes(1);
        expect(rig.publisher.requestMissingSimulationPrices).toHaveBeenCalledWith('company-1', '2026-11-28');
        expect(rig.logs.simulationRead).toHaveBeenCalledWith(expect.objectContaining({ missing: 1 }));
    });
});

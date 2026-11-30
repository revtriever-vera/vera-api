import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { PublishOptions, QueuePublisherPort } from '../../../core/queue/queue.types';
import { AssetPeriodCloseService, TransientHistoryError } from '../../market-data/services/asset-period-close.service';
import { Holding } from '../../portfolio/services/portfolio-snapshot.service';
import { EvolutionLoaded, PortfolioEvolutionReaderService } from '../services/portfolio-evolution-reader.service';
import { PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';
import { PortfolioSimulationPricesApplication } from './portfolio-simulation-prices.application';

const NOW: Date = new Date('2026-11-29T15:00:00Z');
const SUMMARY: Record<string, number> = { found: 24, not_yet_available: 0, never_available: 0, transient: 0, deferred: 0 };

ContextHolder.set({ get: () => ({}), run: async (_context: unknown, fn: () => Promise<unknown>) => fn() } as unknown as AppContext);

function holding(overrides: Partial<Holding>): Holding {
    return {
        kind: 'position',
        id: 'h1',
        assetId: 'a1',
        classId: 'c1',
        valueMinor: 100_000,
        valueSource: 'brapi',
        quantity: '10',
        nativeCurrency: 'BRL',
        isSample: false,
        isZeroQuantity: false,
        matured: false,
        ...overrides
    } as Holding;
}

function loaded(options: { operations?: number; months?: number; holdings?: Holding[]; baseCurrency?: string } = {}): EvolutionLoaded {
    return {
        data: {
            overview: {
                baseCurrency: options.baseCurrency ?? 'BRL',
                holdings: options.holdings ?? [
                    holding({}),
                    holding({ id: 'h2', assetId: 'a2', nativeCurrency: 'USD' }),
                    holding({ id: 'h3', assetId: 'm1', valueSource: 'manual' })
                ]
            },
            positions: [],
            quantityOperations: Array.from({ length: options.operations ?? 0 }, () => ({})),
            cashOperations: [],
            titles: []
        },
        history: new Map(Array.from({ length: options.months ?? 0 }, (_: unknown, index: number) => [`2026-0${String(index + 1)}`, []])),
        rebuild: {},
        ledger: []
    } as unknown as EvolutionLoaded;
}

function rig(
    state: EvolutionLoaded,
    ensure: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(SUMMARY)
): {
    application: PortfolioSimulationPricesApplication;
    ensure: ReturnType<typeof vi.fn>;
} {
    const application: PortfolioSimulationPricesApplication = new PortfolioSimulationPricesApplication(
        { load: vi.fn().mockResolvedValue(state) } as unknown as PortfolioEvolutionReaderService,
        { ensure, closedWeekEnds: vi.fn().mockReturnValue(['2026-11-20', '2026-11-27']) } as unknown as AssetPeriodCloseService,
        {} as PortfolioWatchPublisherService,
        { simulationPricesSkipped: vi.fn(), simulationPricesEnsured: vi.fn() } as unknown as PortfolioWatchLogService
    );
    return { application, ensure };
}

class DedupQueue extends QueuePublisherPort {
    public readonly jobs: Map<string, { readonly delayMs: number | undefined; readonly at: number }> = new Map();
    private clock: number = 0;

    public publish(_queue: string, _type: string, _payload: unknown, options?: PublishOptions): Promise<void> {
        this.clock += 1;
        const id: string = options?.jobId ?? String(this.clock);
        if (this.jobs.has(id) && options?.replaceExisting !== true) {
            return Promise.resolve();
        }
        this.jobs.set(id, { delayMs: options?.delayMs, at: this.clock });
        return Promise.resolve();
    }

    public remove(): Promise<void> {
        return Promise.resolve();
    }
}

describe('PortfolioSimulationPricesApplication', () => {
    it('busca os ativos de hoje com preço de fonte nas semanas da janela, com a PTAX das moedas', async () => {
        const { application, ensure } = rig(loaded());

        expect(await application.ensurePrices('c1', NOW)).toEqual(SUMMARY);
        expect(ensure).toHaveBeenCalledWith(['a1', 'a2'], ['2026-11-20', '2026-11-27'], ['USD'], NOW);
    });

    it('conta com operações registradas busca; com 3 meses reais, não busca nada', async () => {
        const imported = rig(loaded({ operations: 2 }));
        const grown = rig(loaded({ months: 3 }));

        expect(await imported.application.ensurePrices('c1', NOW)).not.toBeNull();
        expect(await grown.application.ensurePrices('c1', NOW)).toBeNull();
        expect(imported.ensure).toHaveBeenCalled();
        expect(grown.ensure).not.toHaveBeenCalled();
    });

    it('um par transitório relança para o job tentar de novo; adiado termina sem erro', async () => {
        const transient = rig(loaded(), vi.fn().mockRejectedValue(new TransientHistoryError(3)));
        const deferred = rig(loaded(), vi.fn().mockResolvedValue({ ...SUMMARY, found: 0, deferred: 24 }));

        await expect(transient.application.ensurePrices('c1', NOW)).rejects.toBeInstanceOf(TransientHistoryError);
        await expect(deferred.application.ensurePrices('c1', NOW)).resolves.toMatchObject({ deferred: 24 });
    });
});

describe('pedidos da busca de preços da simulação', () => {
    it('três mudanças seguidas da carteira viram um job, adiado 15 s a partir da última', async () => {
        const queue: DedupQueue = new DedupQueue();
        const publisher: PortfolioWatchPublisherService = new PortfolioWatchPublisherService(queue);

        await publisher.requestSimulationPrices('c1');
        await publisher.requestSimulationPrices('c1');
        await publisher.requestSimulationPrices('c1');

        expect([...queue.jobs.keys()]).toEqual(['portfolio-simulation-prices-c1']);
        expect(queue.jobs.get('portfolio-simulation-prices-c1')).toEqual({ delayMs: 15_000, at: 3 });
    });

    it('duas leituras seguidas com semana faltando não empurram o job já pedido', async () => {
        const queue: DedupQueue = new DedupQueue();
        const publisher: PortfolioWatchPublisherService = new PortfolioWatchPublisherService(queue);

        await publisher.requestMissingSimulationPrices('c1', '2026-11-29');
        await publisher.requestMissingSimulationPrices('c1', '2026-11-29');

        expect([...queue.jobs.entries()]).toEqual([['portfolio-simulation-prices-c1-read-2026-11-29', { delayMs: undefined, at: 1 }]]);
    });
});

import { describe, expect, it, vi } from 'vitest';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { AssetPeriodCloseDomain } from '../domain/asset-period-close.domain';
import { ExchangeRateDomain } from '../domain/exchange-rate.domain';
import { CloseOutcome, PeriodCloseWrite, QuoteGroup, StoredPeriodClose } from '../domain/market-data.types';
import { CloseResult, HistoricalPriceSourcePort, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { AssetPeriodCloseService, PeriodCloseView } from './asset-period-close.service';
import { HistoricalPriceService } from './historical-price.service';
import { MarketDataLogService } from './market-data-log.service';
import { ProviderBudgetService } from './provider-budget.service';

const NOW: Date = new Date('2026-11-29T15:00:00Z');
const WEEKS: string[] = ['2026-11-13', '2026-11-20'];

class FakeSource extends HistoricalPriceSourcePort {
    public readonly requests: HistoryRequest[] = [];

    public constructor(
        public readonly group: QuoteGroup,
        private readonly outcome: (assetId: string, date: string) => CloseOutcome
    ) {
        super();
    }

    public available(): boolean {
        return true;
    }

    public results(request: HistoryRequest): Promise<CloseResult[]> {
        this.requests.push(request);
        return Promise.resolve(
            request.assets.flatMap((item: ProviderAsset): CloseResult[] =>
                request.dates.map((date: string): CloseResult => {
                    const outcome: CloseOutcome = this.outcome(item.assetId, date);
                    const close: CloseResult['close'] =
                        outcome === 'found'
                            ? {
                                  assetId: item.assetId,
                                  date,
                                  price: '10',
                                  adjustedPrice: '9.9',
                                  currency: item.currency,
                                  priceDate: date,
                                  source: this.group
                              }
                            : null;
                    return { assetId: item.assetId, date, outcome, close };
                })
            )
        );
    }
}

function catalogAsset(id: string, quotesProvider: string, currency: string = 'BRL'): Asset {
    return { id, market: 'B3', externalId: id, symbol: id, currency, quotesProvider } as Asset;
}

interface Rig {
    readonly service: AssetPeriodCloseService;
    readonly record: ReturnType<typeof vi.fn>;
    readonly rateOn: ReturnType<typeof vi.fn>;
    readonly hasRoom: ReturnType<typeof vi.fn>;
}

function rig(sources: HistoricalPriceSourcePort[], assets: Asset[], stored: StoredPeriodClose[] = [], room: boolean = true): Rig {
    const record: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(0);
    const rateOn: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(null);
    const hasRoom: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(room);
    const service: AssetPeriodCloseService = new AssetPeriodCloseService(
        sources,
        { findManyByIds: vi.fn().mockResolvedValue(assets) } as unknown as AssetCatalogService,
        { stored: vi.fn().mockResolvedValue(stored), record } as unknown as AssetPeriodCloseDomain,
        {} as ExchangeRateDomain,
        { rateOn } as unknown as HistoricalPriceService,
        { hasRoom } as unknown as ProviderBudgetService,
        { periodClosesEnsured: vi.fn() } as unknown as MarketDataLogService
    );
    return { service, record, rateOn, hasRoom };
}

function writesOf(record: ReturnType<typeof vi.fn>): PeriodCloseWrite[] {
    return record.mock.calls.flatMap((call: unknown[]) => call[0] as PeriodCloseWrite[]);
}

describe('AssetPeriodCloseService.ensure', () => {
    it('grava o encontrado e o que nunca virá; o que ainda não veio e o adiado não gravam nada', async () => {
        const outcomes: Record<string, CloseOutcome> = {
            'a|2026-11-13': 'found',
            'a|2026-11-20': 'not_yet_available',
            'b|2026-11-13': 'never_available',
            'b|2026-11-20': 'deferred'
        };
        const source: FakeSource = new FakeSource('brapi', (assetId: string, date: string) => outcomes[`${assetId}|${date}`] ?? 'found');
        const { service, record } = rig([source], [catalogAsset('a', 'brapi'), catalogAsset('b', 'brapi')]);

        const summary = await service.ensure(['a', 'b'], WEEKS, [], NOW);

        expect(summary).toMatchObject({ found: 1, not_yet_available: 1, never_available: 1, deferred: 1, transient: 0 });
        expect(writesOf(record)).toEqual([
            expect.objectContaining({ assetId: 'a', periodEnd: '2026-11-13', price: '10', adjustedPrice: '9.9', missed: false }),
            expect.objectContaining({ assetId: 'b', periodEnd: '2026-11-13', price: null, priceDate: null, missed: true })
        ]);
        expect(source.requests[0]).toMatchObject({ period: 'week', budgetShare: 0.6 });
    });

    it('um par transitório lança depois de gravar o resto, para o job tentar de novo', async () => {
        const source: FakeSource = new FakeSource('cvm', (assetId: string) => (assetId === 'a' ? 'transient' : 'found'));
        const { service, record } = rig([source], [catalogAsset('a', 'cvm'), catalogAsset('b', 'cvm')]);

        await expect(service.ensure(['a', 'b'], WEEKS, [], NOW)).rejects.toMatchObject({ name: 'TransientHistoryError', pairs: 2 });
        expect(writesOf(record)).toHaveLength(2);
    });

    it('só pede o que falta, e exterior e cripto nunca chamam fonte nenhuma', async () => {
        const brapi: FakeSource = new FakeSource('brapi', () => 'found');
        const stored: StoredPeriodClose[] = [
            {
                assetId: 'a',
                periodEnd: '2026-11-13',
                price: '10',
                adjustedPrice: null,
                currency: 'BRL',
                priceDate: '2026-11-13',
                source: 'brapi',
                missed: false
            }
        ];
        const { service, record } = rig(
            [brapi],
            [catalogAsset('a', 'brapi'), catalogAsset('aapl', 'us_equities'), catalogAsset('btc', 'coingecko')],
            stored
        );

        await service.ensure(['a', 'aapl', 'btc'], WEEKS, [], NOW);
        const { service: complete } = rig(
            [brapi],
            [catalogAsset('a', 'brapi')],
            [...stored, { ...stored[0], periodEnd: '2026-11-20' } as StoredPeriodClose]
        );
        await complete.ensure(['a'], WEEKS, [], NOW);

        expect(brapi.requests).toHaveLength(1);
        expect(brapi.requests[0]?.assets.map((item: ProviderAsset) => item.assetId)).toEqual(['a']);
        expect(brapi.requests[0]?.dates).toEqual(['2026-11-20']);
        expect(writesOf(record).map((write: PeriodCloseWrite) => write.periodEnd)).toEqual(['2026-11-20']);
    });

    it('guarda a PTAX de cada data das moedas pedidas, nunca do real', async () => {
        const { service, rateOn } = rig([], []);

        await service.ensure([], WEEKS, ['BRL', 'USD', 'USD'], NOW);

        expect(rateOn.mock.calls).toEqual([
            ['USD', '2026-11-13'],
            ['USD', '2026-11-20']
        ]);
    });
});

describe('AssetPeriodCloseService.view', () => {
    it('lista o que falta por par, sem a brapi quando o uso do mês passou de 60%, e diz quem tem histórico grátis', async () => {
        const assets: Asset[] = [catalogAsset('a', 'brapi'), catalogAsset('f', 'cvm'), catalogAsset('aapl', 'us_equities')];
        const sources: HistoricalPriceSourcePort[] = [new FakeSource('brapi', () => 'found'), new FakeSource('cvm', () => 'found')];

        const open: PeriodCloseView = await rig(sources, assets).service.view(['a', 'f', 'aapl'], WEEKS, NOW);
        const full: PeriodCloseView = await rig(sources, assets, [], false).service.view(['a', 'f', 'aapl'], WEEKS, NOW);

        expect(open.missing).toHaveLength(4);
        expect(full.missing.map((pair) => pair.assetId)).toEqual(['f', 'f']);
        expect([...open.freeHistory].sort()).toEqual(['a', 'f']);
    });
});

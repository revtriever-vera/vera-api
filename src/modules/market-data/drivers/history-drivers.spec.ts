import { afterEach, describe, expect, it, vi } from 'vitest';
import { CvmDailyInformeReaderService, DailyQuote } from '../../catalog/services/cvm-daily-informe-reader.service';
import { TesouroCsvReaderService, TesouroMonthCloses } from '../../catalog/services/tesouro-csv-reader.service';
import { HistoricalClose } from '../ports/historical-price-source.port';
import { MarketDataLogService } from '../services/market-data-log.service';
import { BrapiHistoryDriver } from './brapi-history.driver';
import { CvmHistoryDriver } from './cvm-history.driver';
import { asset, budget, jsonResponse, testConfig } from './driver-test-support';
import { MockHistoryDriver } from './mock-history.driver';
import { TesouroHistoryDriver } from './tesouro-history.driver';

const NOW: Date = new Date('2026-11-28T12:00:00Z');

function logs(): MarketDataLogService {
    return { historyFailed: vi.fn(), fundHistoryFailed: vi.fn() } as unknown as MarketDataLogService;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('TesouroHistoryDriver', () => {
    it('dá a cada fim de mês o último PU Base daquele mês, do arquivo lido uma vez', async () => {
        const closes: TesouroMonthCloses = new Map([
            [
                'selic:2029-03-01',
                new Map([
                    ['2025-01', { baseDate: '2025-01-31', price: '14800.1' }],
                    ['2025-02', { baseDate: '2025-02-27', price: '14950.5' }]
                ])
            ]
        ]);
        const readMonthCloses: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(closes);
        const driver: TesouroHistoryDriver = new TesouroHistoryDriver({ readMonthCloses } as unknown as TesouroCsvReaderService);

        const found: HistoricalClose[] = await driver.closes(
            [asset('selic:2029-03-01', 'TESOURO')],
            ['2025-01-31', '2025-02-28', '2025-03-31'],
            NOW
        );

        expect(readMonthCloses).toHaveBeenCalledTimes(1);
        expect(found).toEqual([
            {
                assetId: 'id-selic:2029-03-01',
                date: '2025-01-31',
                price: '14800.1',
                currency: 'BRL',
                priceDate: '2025-01-31',
                source: 'tesouro'
            },
            {
                assetId: 'id-selic:2029-03-01',
                date: '2025-02-28',
                price: '14950.5',
                currency: 'BRL',
                priceDate: '2025-02-27',
                source: 'tesouro'
            }
        ]);
    });
});

describe('CvmHistoryDriver', () => {
    it('lê o informe de cada mês uma vez para todos os fundos e reserva o orçamento da CVM', async () => {
        const latestQuotes: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockImplementation(async (months: string[]) =>
                Promise.resolve(
                    new Map<string, DailyQuote>(
                        months[0] === '202501'
                            ? [['111', { date: '2025-01-31', quota: '1.5' }]]
                            : [['222', { date: '2025-02-28', quota: '2.5' }]]
                    )
                )
            );
        const { service, reserve } = budget();
        const driver: CvmHistoryDriver = new CvmHistoryDriver({ latestQuotes } as unknown as CvmDailyInformeReaderService, service, logs());

        const found: HistoricalClose[] = await driver.closes([asset('111', 'CVM'), asset('222', 'CVM')], ['2025-01-31', '2025-02-28'], NOW);

        expect(reserve).toHaveBeenCalledWith('cvm', 2, NOW);
        expect(latestQuotes).toHaveBeenCalledTimes(2);
        expect(found.map((close: HistoricalClose) => [close.assetId, close.date, close.price])).toEqual([
            ['id-111', '2025-01-31', '1.5'],
            ['id-222', '2025-02-28', '2.5']
        ]);
    });

    it('sem orçamento não baixa nada, e um mês que falha não derruba os outros', async () => {
        const latestQuotes: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValue(new Map([['111', { date: '2025-02-28', quota: '3' }]]));
        const refused: CvmHistoryDriver = new CvmHistoryDriver(
            { latestQuotes } as unknown as CvmDailyInformeReaderService,
            budget([false]).service,
            logs()
        );
        const driver: CvmHistoryDriver = new CvmHistoryDriver(
            { latestQuotes } as unknown as CvmDailyInformeReaderService,
            budget().service,
            logs()
        );

        expect(await refused.closes([asset('111', 'CVM')], ['2025-01-31'], NOW)).toEqual([]);
        expect(latestQuotes).not.toHaveBeenCalled();
        const found: HistoricalClose[] = await driver.closes([asset('111', 'CVM')], ['2025-01-31', '2025-02-28'], NOW);
        expect(found.map((close: HistoricalClose) => close.date)).toEqual(['2025-02-28']);
    });
});

describe('BrapiHistoryDriver', () => {
    const MONTHLY: unknown = {
        results: [
            {
                symbol: 'PETR4',
                historicalDataPrice: [
                    { date: Date.parse('2026-09-01T13:00:00Z') / 1000, close: 37.2 },
                    { date: Date.parse('2026-10-01T13:00:00Z') / 1000, close: 38.05 },
                    { date: Date.parse('2026-11-03T13:00:00Z') / 1000, close: 36.4 }
                ]
            }
        ]
    };

    it('pede o fechamento mensal de 3 meses, um ticker por chamada, dentro do orçamento da brapi', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(jsonResponse(MONTHLY));
        vi.stubGlobal('fetch', fetchMock);
        const { service, reserve } = budget();
        const driver: BrapiHistoryDriver = new BrapiHistoryDriver(testConfig(), service, logs());

        const found: HistoricalClose[] = await driver.closes([asset('PETR4')], ['2026-09-30', '2026-10-31'], NOW);

        expect(reserve).toHaveBeenCalledWith('brapi', 1, NOW);
        expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://brapi.test/api/quote/PETR4?range=3mo&interval=1mo');
        expect(found.map((close: HistoricalClose) => [close.date, close.price, close.source])).toEqual([
            ['2026-09-30', '37.2', 'brapi'],
            ['2026-10-31', '38.05', 'brapi']
        ]);
    });

    it('sem token, ou com o orçamento esgotado, não chama a brapi', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(jsonResponse(MONTHLY));
        vi.stubGlobal('fetch', fetchMock);
        const withoutToken: BrapiHistoryDriver = new BrapiHistoryDriver(testConfig({ BRAPI_TOKEN: '' }), budget().service, logs());
        const withoutBudget: BrapiHistoryDriver = new BrapiHistoryDriver(testConfig(), budget([false]).service, logs());

        expect(await withoutToken.closes([asset('PETR4')], ['2026-10-31'], NOW)).toEqual([]);
        expect(await withoutBudget.closes([asset('PETR4')], ['2026-10-31'], NOW)).toEqual([]);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('uma resposta fora do formato vira lista vazia, com o log da fonte', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ unexpected: true })));
        const historyFailed: ReturnType<typeof vi.fn> = vi.fn();
        const log: MarketDataLogService = { historyFailed } as unknown as MarketDataLogService;
        const driver: BrapiHistoryDriver = new BrapiHistoryDriver(testConfig(), budget().service, log);

        expect(await driver.closes([asset('PETR4')], ['2026-10-31'], NOW)).toEqual([]);
        expect(historyFailed).toHaveBeenCalledWith('brapi', expect.anything());
    });
});

describe('MockHistoryDriver', () => {
    it('dá o mesmo preço do mock de cotação para cada data pedida', async () => {
        const found: HistoricalClose[] = await new MockHistoryDriver('tesouro').closes(
            [asset('selic:2029-03-01', 'TESOURO')],
            ['2025-01-31']
        );

        expect(found).toEqual([
            { assetId: 'id-selic:2029-03-01', date: '2025-01-31', price: '16200', currency: 'BRL', priceDate: '2025-01-31', source: 'mock' }
        ]);
    });
});

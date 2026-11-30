import { afterEach, describe, expect, it, vi } from 'vitest';
import { CvmDailyInformeReaderService, DailyQuote } from '../../catalog/services/cvm-daily-informe-reader.service';
import { TesouroCsvReaderService, TesouroMonthCloses } from '../../catalog/services/tesouro-csv-reader.service';
import { HistoryPeriod } from '../domain/market-data.types';
import { CloseResult, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { FundQuoteHistoryService } from '../services/fund-quote-history.service';
import { MarketDataLogService } from '../services/market-data-log.service';
import { ProviderBudgetService } from '../services/provider-budget.service';
import { ProviderCallLockService } from '../services/provider-call-lock.service';
import { BrapiHistoryDriver } from './brapi-history.driver';
import { CvmHistoryDriver } from './cvm-history.driver';
import { asset, budget, jsonResponse, testConfig } from './driver-test-support';
import { MockHistoryDriver } from './mock-history.driver';
import { TesouroHistoryDriver } from './tesouro-history.driver';

const NOW: Date = new Date('2026-11-28T12:00:00Z');

function logs(): MarketDataLogService {
    return { historyFailed: vi.fn(), fundHistoryFailed: vi.fn() } as unknown as MarketDataLogService;
}

function lock(): ProviderCallLockService {
    return { serialized: vi.fn(async (_: string, call: () => Promise<unknown>) => call()) } as unknown as ProviderCallLockService;
}

function request(assets: ProviderAsset[], dates: string[], period: HistoryPeriod = 'month', now: Date = NOW): HistoryRequest {
    return { assets, dates, period, now, budgetShare: 1 };
}

function found(results: CloseResult[]): [string, string, string | undefined, string | undefined][] {
    return results
        .filter((result: CloseResult) => result.outcome === 'found')
        .map((result: CloseResult) => [result.assetId, result.date, result.close?.price, result.close?.priceDate]);
}

interface BrapiRig {
    readonly driver: BrapiHistoryDriver;
    readonly reserve: ReturnType<typeof vi.fn>;
    readonly fetchMock: ReturnType<typeof vi.fn>;
}

function brapiDriver(fetched: unknown, status: number = 200, answers: boolean[] = [], log: MarketDataLogService = logs()): BrapiRig {
    const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(async () => Promise.resolve(jsonResponse(fetched, status)));
    vi.stubGlobal('fetch', fetchMock);
    const reserve: ReturnType<typeof vi.fn> = vi.fn();
    answers.forEach((answer: boolean) => reserve.mockResolvedValueOnce(answer));
    reserve.mockResolvedValue(true);
    const driver: BrapiHistoryDriver = new BrapiHistoryDriver(
        testConfig(),
        { reserveWithin: reserve } as unknown as ProviderBudgetService,
        lock(),
        log
    );
    return { driver, reserve, fetchMock };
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
        const driver: TesouroHistoryDriver = new TesouroHistoryDriver({ readMonthCloses } as unknown as TesouroCsvReaderService, logs());

        const results: CloseResult[] = await driver.results(
            request([asset('selic:2029-03-01', 'TESOURO')], ['2025-01-31', '2025-02-28', '2025-03-31'])
        );

        expect(readMonthCloses).toHaveBeenCalledTimes(1);
        expect(found(results)).toEqual([
            ['id-selic:2029-03-01', '2025-01-31', '14800.1', '2025-01-31'],
            ['id-selic:2029-03-01', '2025-02-28', '14950.5', '2025-02-27']
        ]);
        expect(results.at(-1)?.outcome).toBe('never_available');
    });

    it('na semana lê os fechamentos semanais, e o arquivo fora do ar é transitório', async () => {
        const readWeekCloses: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(new Map([['selic:2029-03-01', new Map([['2026-11-20', { baseDate: '2026-11-19', price: '17070.4' }]])]]))
            .mockRejectedValueOnce(new Error('offline'));
        const driver: TesouroHistoryDriver = new TesouroHistoryDriver({ readWeekCloses } as unknown as TesouroCsvReaderService, logs());

        const results: CloseResult[] = await driver.results(request([asset('selic:2029-03-01', 'TESOURO')], ['2026-11-20'], 'week'));
        const failed: CloseResult[] = await driver.results(request([asset('selic:2029-03-01', 'TESOURO')], ['2026-11-20'], 'week'));

        expect(found(results)).toEqual([['id-selic:2029-03-01', '2026-11-20', '17070.4', '2026-11-19']]);
        expect(failed.map((result: CloseResult) => result.outcome)).toEqual(['transient']);
    });
});

describe('CvmHistoryDriver', () => {
    function cvm(
        reader: Partial<CvmDailyInformeReaderService>,
        funds: Partial<FundQuoteHistoryService> = {},
        answers: boolean[] = []
    ): CvmHistoryDriver {
        return new CvmHistoryDriver(
            reader as CvmDailyInformeReaderService,
            funds as FundQuoteHistoryService,
            budget(answers).service,
            logs()
        );
    }

    it('no mês lê o informe de cada mês uma vez para todos os fundos e reserva o orçamento da CVM', async () => {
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

        const results: CloseResult[] = await cvm({ latestQuotes }).results(
            request([asset('111', 'CVM'), asset('222', 'CVM')], ['2025-01-31', '2025-02-28'])
        );

        expect(latestQuotes).toHaveBeenCalledTimes(2);
        expect(found(results)).toEqual([
            ['id-111', '2025-01-31', '1.5', '2025-01-31'],
            ['id-222', '2025-02-28', '2.5', '2025-02-28']
        ]);
    });

    it('no mês, sem orçamento é adiado sem baixar nada, e um mês que falha é transitório sem derrubar os outros', async () => {
        const latestQuotes: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValue(new Map([['111', { date: '2025-02-28', quota: '3' }]]));

        const refused: CloseResult[] = await cvm({ latestQuotes }, {}, [false]).results(request([asset('111', 'CVM')], ['2025-01-31']));
        expect(refused.map((result: CloseResult) => result.outcome)).toEqual(['deferred']);
        expect(latestQuotes).not.toHaveBeenCalled();

        const results: CloseResult[] = await cvm({ latestQuotes }).results(request([asset('111', 'CVM')], ['2025-01-31', '2025-02-28']));
        expect(results.map((result: CloseResult) => result.outcome)).toEqual(['transient', 'found']);
    });

    it('na semana lê a cota diária guardada pelo histórico de fundos, que busca por mês', async () => {
        const history: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce({
                points: [
                    { date: '2026-11-12', quota: '1.20' },
                    { date: '2026-11-13', quota: '1.21' },
                    { date: '2026-11-19', quota: '1.25' }
                ],
                complete: true,
                deferred: false
            })
            .mockResolvedValueOnce({ points: [], complete: false, deferred: true });
        const driver: CvmHistoryDriver = cvm({}, { history });

        const results: CloseResult[] = await driver.results(request([asset('111', 'CVM')], ['2026-11-13', '2026-11-20'], 'week'));
        const deferred: CloseResult[] = await driver.results(request([asset('111', 'CVM')], ['2026-11-13'], 'week'));

        expect(history).toHaveBeenCalledWith({ assetId: 'id-111', seriesKey: '111' }, '2026-11-09', '2026-11-28', NOW);
        expect(found(results)).toEqual([
            ['id-111', '2026-11-13', '1.21', '2026-11-13'],
            ['id-111', '2026-11-20', '1.25', '2026-11-19']
        ]);
        expect(deferred.map((result: CloseResult) => result.outcome)).toEqual(['deferred']);
    });
});

describe('BrapiHistoryDriver', () => {
    const DAILY: unknown = {
        results: [
            {
                symbol: 'HGLG11',
                historicalDataPrice: [
                    { date: Date.parse('2026-09-30T13:00:00Z') / 1000, close: 37.2, adjustedClose: 36.9 },
                    { date: Date.parse('2026-10-30T13:00:00Z') / 1000, close: 38.05, adjustedClose: 37.9 },
                    { date: Date.parse('2026-11-19T13:00:00Z') / 1000, close: 36.4, adjustedClose: 36.4 }
                ]
            }
        ]
    };

    it('pede 3 meses de pregões diários, um ticker por chamada, dentro do orçamento da brapi', async () => {
        const { driver, reserve, fetchMock } = brapiDriver(DAILY);

        const results: CloseResult[] = await driver.results(request([asset('HGLG11')], ['2026-09-30', '2026-10-31']));

        expect(reserve).toHaveBeenCalledWith('brapi', 1, 1, NOW);
        expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://brapi.test/api/quote/HGLG11?range=3mo&interval=1d');
        expect(found(results)).toEqual([
            ['id-HGLG11', '2026-09-30', '37.2', '2026-09-30'],
            ['id-HGLG11', '2026-10-31', '38.05', '2026-10-30']
        ]);
        expect(results[0]?.close?.adjustedPrice).toBe('36.9');
    });

    it('o fechamento do fim de mês é o último pregão do mês, com a data do pregão', async () => {
        const daily: unknown = {
            results: [
                {
                    symbol: 'HGLG11',
                    historicalDataPrice: [
                        { date: Date.parse('2025-02-27T13:00:00Z') / 1000, close: 160.4, adjustedClose: 158.1 },
                        { date: Date.parse('2025-02-26T13:00:00Z') / 1000, close: 159.9, adjustedClose: 157.6 },
                        { date: Date.parse('2025-03-03T13:00:00Z') / 1000, close: 161 }
                    ]
                }
            ]
        };
        const { driver } = brapiDriver(daily);

        const results: CloseResult[] = await driver.results(request([asset('HGLG11')], ['2025-02-28']));

        expect(results[0]?.close).toEqual({
            assetId: 'id-HGLG11',
            date: '2025-02-28',
            price: '160.4',
            adjustedPrice: '158.1',
            currency: 'BRL',
            priceDate: '2025-02-27',
            source: 'brapi'
        });
    });

    it('a semana com feriado na sexta usa o pregão de quinta, e uma chamada serve as 12 semanas', async () => {
        const { driver, fetchMock } = brapiDriver(DAILY);
        const weeks: string[] = ['2026-09-11', '2026-10-02', '2026-10-30', '2026-11-20'];

        const results: CloseResult[] = await driver.results(request([asset('HGLG11')], weeks, 'week'));

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(found(results)).toEqual([
            ['id-HGLG11', '2026-10-02', '37.2', '2026-09-30'],
            ['id-HGLG11', '2026-10-30', '38.05', '2026-10-30'],
            ['id-HGLG11', '2026-11-20', '36.4', '2026-11-19']
        ]);
        expect(results[0]?.outcome).toBe('never_available');
    });

    it('a recusa da brapi vira o log da fonte com a mensagem dela, sem pedir de novo', async () => {
        const message: string = 'O intervalo "1mo" não está disponível no seu plano. Intervalos permitidos: 1d';
        const historyFailed: ReturnType<typeof vi.fn> = vi.fn();
        const { driver } = brapiDriver({ error: true, message }, 400, [], { historyFailed } as unknown as MarketDataLogService);

        const results: CloseResult[] = await driver.results(request([asset('HGLG11')], ['2025-02-28']));

        expect(results.map((result: CloseResult) => result.outcome)).toEqual(['never_available']);
        expect(historyFailed).toHaveBeenCalledWith(
            'brapi',
            expect.objectContaining({ reason: 'market-data.provider_rejected', providerMessage: message })
        );
    });

    it('rede, 5xx e 429 são transitórios', async () => {
        const { driver } = brapiDriver({ error: true, message: 'limite' }, 429);

        const results: CloseResult[] = await driver.results(request([asset('HGLG11')], ['2026-11-20'], 'week'));

        expect(results.map((result: CloseResult) => result.outcome)).toEqual(['transient']);
    });

    it('sem token, ou com o orçamento recusado, fica adiado sem chamar a brapi', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(jsonResponse(DAILY));
        vi.stubGlobal('fetch', fetchMock);
        const withoutToken: BrapiHistoryDriver = new BrapiHistoryDriver(testConfig({ BRAPI_TOKEN: '' }), budget().service, lock(), logs());
        const { driver: withoutBudget } = brapiDriver(DAILY, 200, [false]);
        vi.stubGlobal('fetch', fetchMock);

        expect(withoutToken.available()).toBe(false);
        expect(
            (await withoutToken.results(request([asset('HGLG11')], ['2026-10-31']))).map((result: CloseResult) => result.outcome)
        ).toEqual(['deferred']);
        expect(
            (await withoutBudget.results(request([asset('HGLG11'), asset('KNRI11')], ['2026-10-31']))).map(
                (result: CloseResult) => result.outcome
            )
        ).toEqual(['deferred', 'deferred']);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('uma resposta fora do formato fica sem preço, com o log da fonte', async () => {
        const { driver } = brapiDriver({ unexpected: true });

        const results: CloseResult[] = await driver.results(request([asset('HGLG11')], ['2026-10-31']));

        expect(results.map((result: CloseResult) => result.outcome)).toEqual(['never_available']);
    });
});

describe('MockHistoryDriver', () => {
    it('no mês dá o mesmo preço do mock de cotação; na semana varia por data, sempre igual para a mesma data', async () => {
        const driver: MockHistoryDriver = new MockHistoryDriver('tesouro');
        const selic: ProviderAsset = asset('selic:2029-03-01', 'TESOURO');

        const monthly: CloseResult[] = await driver.results(request([selic], ['2025-01-31']));
        const weekly: CloseResult[] = await driver.results(request([selic], ['2026-11-13', '2026-11-20'], 'week'));
        const again: CloseResult[] = await driver.results(request([selic], ['2026-11-13'], 'week', new Date('2026-12-30T12:00:00Z')));

        expect(monthly[0]?.close).toEqual({
            assetId: 'id-selic:2029-03-01',
            date: '2025-01-31',
            price: '16200',
            adjustedPrice: null,
            currency: 'BRL',
            priceDate: '2025-01-31',
            source: 'mock'
        });
        expect(weekly[0]?.close?.price).not.toBe(weekly[1]?.close?.price);
        expect(again[0]?.close?.price).toBe(weekly[0]?.close?.price);
    });
});

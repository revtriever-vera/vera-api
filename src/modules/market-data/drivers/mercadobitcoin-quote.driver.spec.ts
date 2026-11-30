import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoredRate } from '../domain/market-data.types';
import { ProviderAsset } from '../ports/quote-provider.port';
import { ExchangeRateReaderService } from '../services/exchange-rate-reader.service';
import { asset, budget, jsonResponse, testConfig } from './driver-test-support';
import { MercadoBitcoinQuoteDriver } from './mercadobitcoin-quote.driver';

const TICKER_DATE: number = 1_791_547_200;
const PTAX: StoredRate = { currency: 'USD', brlPerUnit: '5.4', date: '2026-10-09', source: 'bcb-ptax' };

function crypto(symbol: string, externalId: string = symbol.toLowerCase()): ProviderAsset {
    return { ...asset(externalId, 'CRYPTO', 'USD'), symbol };
}

function ticker(pair: string, last: string): Record<string, unknown> {
    return { pair, high: last, low: last, vol: '1.00000000', last, buy: last, sell: last, open: last, date: TICKER_DATE };
}

function rates(rate: StoredRate | null = PTAX): { service: ExchangeRateReaderService; latest: ReturnType<typeof vi.fn> } {
    const latest: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(rate);
    return { service: { latest } as unknown as ExchangeRateReaderService, latest };
}

function driver(
    reader: ExchangeRateReaderService = rates().service,
    service: ReturnType<typeof budget>['service'] = budget().service
): MercadoBitcoinQuoteDriver {
    return new MercadoBitcoinQuoteDriver(testConfig({ MERCADOBITCOIN_BASE_URL: 'https://mercadobitcoin.test/api/v4' }), service, reader);
}

const BTC: ProviderAsset = crypto('BTC', 'bitcoin');
const ETH: ProviderAsset = crypto('ETH', 'ethereum');

describe('MercadoBitcoinQuoteDriver', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('quotes several coins in one call by symbol, converting the BRL last price to USD by the PTAX', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValue(jsonResponse([ticker('BTC-BRL', '338592.00000000'), ticker('ETH-BRL', '9471.00000000')]));
        vi.stubGlobal('fetch', fetchMock);
        const { service, reserve } = budget();
        const reader = rates();

        const result = await driver(reader.service, service).fetchBatch([BTC, ETH]);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(reserve).toHaveBeenCalledTimes(1);
        expect(reader.latest).toHaveBeenCalledTimes(1);
        expect(reader.latest).toHaveBeenCalledWith('USD', expect.any(Date));
        expect(result.failures).toEqual([]);
        expect(result.quotes).toEqual([
            {
                assetId: 'id-bitcoin',
                price: '62702.22222222',
                currency: 'USD',
                priceDate: '2026-10-09',
                source: 'mercadobitcoin',
                logoUrl: null
            },
            {
                assetId: 'id-ethereum',
                price: '1753.88888889',
                currency: 'USD',
                priceDate: '2026-10-09',
                source: 'mercadobitcoin',
                logoUrl: null
            }
        ]);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://mercadobitcoin.test/api/v4/tickers?symbols=BTC-BRL,ETH-BRL');
        expect((init.headers as Record<string, string>)['User-Agent']).toMatch(/^Vera\//);
    });

    it('sends the ticker of an asset registered by the account, never its externalId', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(jsonResponse([ticker('ZCOIN-BRL', '10')]));
        vi.stubGlobal('fetch', fetchMock);
        const own: ProviderAsset = crypto('ZCOIN', '0199aaaa-0000-7000-8000-000000000001:ZCOIN');

        const result = await driver().fetchBatch([own]);

        const [url] = fetchMock.mock.calls[0] as [string];
        expect(url).toBe('https://mercadobitcoin.test/api/v4/tickers?symbols=ZCOIN-BRL');
        expect(url).not.toContain('0199aaaa');
        expect(result.quotes[0]?.price).toBe('1.85185185');
    });

    it('fails as not found the coin the exchange does not list, and a symbol it could never list, without sending it', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(jsonResponse([ticker('BTC-BRL', '338592')]));
        vi.stubGlobal('fetch', fetchMock);

        const result = await driver().fetchBatch([BTC, crypto('ZZZQX'), crypto('BRK.B')]);

        expect(result.quotes.map((quote) => quote.assetId)).toEqual(['id-bitcoin']);
        expect(result.failures).toEqual([
            { assetId: 'id-brk.b', stage: 'not_found', reason: 'market-data.symbol_unknown' },
            { assetId: 'id-zzzqx', stage: 'not_found', reason: 'market-data.symbol_unknown' }
        ]);
        const [url] = fetchMock.mock.calls[0] as [string];
        expect(url).toBe('https://mercadobitcoin.test/api/v4/tickers?symbols=BTC-BRL,ZZZQX-BRL');
    });

    it('turns the Cloudflare 403 into rejected and 429 into rate limited for the whole call', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('<html>blocked</html>', { status: 403 })));
        const rejected = await driver().fetchBatch([BTC, ETH]);
        expect(rejected.failures.map((failure) => failure.reason)).toEqual([
            'market-data.provider_rejected',
            'market-data.provider_rejected'
        ]);

        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{}', { status: 429 })));
        const limited = await driver().fetchBatch([BTC]);
        expect(limited.failures).toEqual([{ assetId: 'id-bitcoin', stage: 'request', reason: 'market-data.provider_rate_limited' }]);
    });

    it('fails a body that is not the tickers list, or a price that is not a decimal', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ code: 'API_ERROR' })));
        expect((await driver().fetchBatch([BTC])).failures[0]).toMatchObject({
            stage: 'parse',
            reason: 'market-data.provider_format_invalid'
        });

        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse([{ ...ticker('BTC-BRL', '1'), last: '1,5' }])));
        expect((await driver().fetchBatch([BTC])).failures[0]).toMatchObject({ stage: 'parse' });
    });

    it('stores nothing and calls nobody when there is no PTAX to convert the price', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        const { service, reserve } = budget();

        const result = await driver(rates(null).service, service).fetchBatch([BTC, ETH]);

        expect(fetchMock).not.toHaveBeenCalled();
        expect(reserve).not.toHaveBeenCalled();
        expect(result.quotes).toEqual([]);
        expect(result.failures.map((failure) => failure.reason)).toEqual([
            'market-data.exchange_rate_unavailable',
            'market-data.exchange_rate_unavailable'
        ]);
    });

    it('splits a large chunk into calls of 50 coins and fails as budget what the budget refuses', async () => {
        const many: ProviderAsset[] = Array.from({ length: 60 }, (_unused: unknown, index: number) => crypto(`C${String(index)}`));
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(jsonResponse([]));
        vi.stubGlobal('fetch', fetchMock);

        const result = await driver(rates().service, budget([true, false]).service).fetchBatch(many);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(((fetchMock.mock.calls[0] as [string])[0].split('=')[1] ?? '').split(',')).toHaveLength(50);
        expect(result.failures.filter((failure) => failure.stage === 'budget')).toHaveLength(10);
        expect(result.failures.filter((failure) => failure.stage === 'not_found')).toHaveLength(50);
    });
});

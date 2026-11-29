import { describe, expect, it } from 'vitest';
import { limitVariable, parseMarketDataConfig } from './market-data.config';

describe('parseMarketDataConfig', () => {
    it('outside local the mock driver is never accepted, even when asked for', () => {
        for (const env of [{}, { IS_LOCAL: 'false' }, { MARKET_DATA_DRIVER: 'mock' }, { BRAPI_TOKEN: 'k', MARKET_DATA_DRIVER: 'mock' }]) {
            expect(parseMarketDataConfig(env).DRIVER).toBe('live');
        }
    });

    it('defaults to the mock driver when no key is configured', () => {
        const config = parseMarketDataConfig({ IS_LOCAL: 'true' });

        expect(config.DRIVER).toBe('mock');
        expect(config.US_QUOTE_PROVIDERS).toEqual(['finnhub', 'twelvedata', 'alphavantage']);
        expect(config.MARKET_DATA_HTTP_TIMEOUT_MS).toBe(8000);
        expect(config.BRAPI_MAX_TICKERS_PER_REQUEST).toBe(1);
        expect(config.CRYPTO_QUOTE_PROVIDERS).toEqual(['coingecko', 'mercadobitcoin']);
        expect(config.MERCADOBITCOIN_QUOTES).toBe(false);
        expect(config.MERCADOBITCOIN_BASE_URL).toBe('https://api.mercadobitcoin.net/api/v4');
        expect(config.LIMITS.mercadobitcoin).toEqual({ minute: 60 });
    });

    it('turns the Mercado Bitcoin on only with on, and reads its limit like the other providers', () => {
        expect(parseMarketDataConfig({ MERCADOBITCOIN_QUOTES: ' on ' }).MERCADOBITCOIN_QUOTES).toBe(true);
        expect(parseMarketDataConfig({ MERCADOBITCOIN_QUOTES: 'unset' }).MERCADOBITCOIN_QUOTES).toBe(false);
        expect(parseMarketDataConfig({ MERCADOBITCOIN_LIMIT_MINUTE: '20' }).LIMITS.mercadobitcoin).toEqual({ minute: 20 });
    });

    it('goes live when any key is configured and respects an explicit driver', () => {
        expect(parseMarketDataConfig({ IS_LOCAL: 'true', BRAPI_TOKEN: 'k' }).DRIVER).toBe('live');
        expect(parseMarketDataConfig({ IS_LOCAL: 'true', BRAPI_TOKEN: 'k', MARKET_DATA_DRIVER: 'mock' }).DRIVER).toBe('mock');
        expect(parseMarketDataConfig({ IS_LOCAL: 'true', MARKET_DATA_DRIVER: 'live' }).DRIVER).toBe('live');
    });

    it('treats blank values as unset', () => {
        const config = parseMarketDataConfig({ IS_LOCAL: 'true', BRAPI_TOKEN: '  ', FINNHUB_API_KEY: '', FINNHUB_LIMIT_MINUTE: ' ' });

        expect(config.BRAPI_TOKEN).toBeUndefined();
        expect(config.DRIVER).toBe('mock');
        expect(config.LIMITS.finnhub).toEqual({ minute: 50 });
    });

    it('treats the unset placeholder as no key', () => {
        const config = parseMarketDataConfig({ IS_LOCAL: 'true', TWELVEDATA_API_KEY: 'unset', ALPHAVANTAGE_API_KEY: 'UNSET' });

        expect(config.TWELVEDATA_API_KEY).toBeUndefined();
        expect(config.ALPHAVANTAGE_API_KEY).toBeUndefined();
        expect(config.DRIVER).toBe('mock');
    });

    it('defaults the budgets to the free plan limits', () => {
        const config = parseMarketDataConfig({});

        expect(config.LIMITS.brapi).toEqual({ month: 15_000 });
        expect(config.LIMITS.twelvedata).toEqual({ minute: 8, day: 800 });
        expect(config.LIMITS.alphavantage).toEqual({ day: 25 });
        expect(config.LIMITS.coingecko).toEqual({ minute: 100, month: 10_000 });
        expect(config.LIMITS.cvm).toEqual({ day: 200 });
    });

    it('reads the budget limits from the environment over the defaults', () => {
        const config = parseMarketDataConfig({ FINNHUB_LIMIT_MINUTE: '30', COINGECKO_LIMIT_DAY: '100' });

        expect(config.LIMITS.finnhub).toEqual({ minute: 30 });
        expect(config.LIMITS.coingecko).toEqual({ minute: 100, day: 100, month: 10_000 });
        expect(config.LIMITS.tesouro).toEqual({});
        expect(limitVariable('alphavantage', 'day')).toBe('ALPHAVANTAGE_LIMIT_DAY');
    });

    it('keeps the US provider order from the variable and drops unknown names', () => {
        expect(parseMarketDataConfig({ US_QUOTE_PROVIDERS: 'twelvedata, finnhub,bogus' }).US_QUOTE_PROVIDERS).toEqual([
            'twelvedata',
            'finnhub'
        ]);
    });

    it('rejects invalid numbers and urls', () => {
        expect(() => parseMarketDataConfig({ FINNHUB_LIMIT_MINUTE: 'abc' })).toThrow();
        expect(() => parseMarketDataConfig({ BRAPI_BASE_URL: 'not a url' })).toThrow();
    });
});

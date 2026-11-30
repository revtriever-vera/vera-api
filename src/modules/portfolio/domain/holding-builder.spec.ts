import { describe, expect, it } from 'vitest';
import { PTAX_RATE } from '../../../../test/support/portfolio-fixtures';
import {
    BareHolding,
    ChosenPrice,
    chosenPriceOf,
    isDailyLiquidityTreasury,
    positionHolding,
    titleHolding,
    ValuationContext
} from './holding-builder';
import { SourceAsset, SourceManualPrice, SourcePosition, SourceQuote, SourceTitle } from './portfolio.types';

const AAPL: SourceAsset = {
    id: 'asset-aapl',
    symbol: 'AAPL',
    name: 'Apple',
    market: 'US',
    typeGroup: 'acoes_eua',
    currency: 'USD',
    quantityDecimals: 6,
    dollarExposure: false,
    assetKind: 'stock',
    sector: null,
    issuerGroupId: null
};

const POSITION: SourcePosition = { id: 'position-aapl', assetId: AAPL.id, quantity: '10', isSample: false, holderUserId: null };

function quoteOf(priceDate: string, stale: boolean): SourceQuote {
    return { assetId: AAPL.id, price: '230', currency: 'USD', priceDate, source: 'finnhub', stale };
}

function manualOf(priceDate: string, stale: boolean = false): SourceManualPrice {
    return { assetId: AAPL.id, price: '200', currency: 'USD', priceDate, stale };
}

describe('chosenPriceOf', () => {
    it('uses the price entered by the account when there is no provider quote', () => {
        expect(chosenPriceOf(AAPL, null, manualOf('2026-11-20'))).toEqual({
            price: '200',
            currency: 'USD',
            priceDate: '2026-11-20',
            valueSource: 'manual',
            stale: false
        });
    });

    it('lets a fresh provider quote win over a newer entered price', () => {
        const chosen: ChosenPrice | null = chosenPriceOf(AAPL, quoteOf('2026-11-01', false), manualOf('2026-11-20'));

        expect(chosen).toMatchObject({ price: '230', valueSource: 'finnhub', priceDate: '2026-11-01' });
    });

    it('lets a newer entered price win over a stale provider quote', () => {
        const chosen: ChosenPrice | null = chosenPriceOf(AAPL, quoteOf('2026-11-01', true), manualOf('2026-11-20'));

        expect(chosen).toMatchObject({ price: '200', valueSource: 'manual', priceDate: '2026-11-20' });
    });

    it('keeps a stale provider quote when the entered price is not newer', () => {
        expect(chosenPriceOf(AAPL, quoteOf('2026-11-20', true), manualOf('2026-11-20'))).toMatchObject({
            valueSource: 'finnhub',
            stale: true
        });
        expect(chosenPriceOf(AAPL, quoteOf('2026-11-20', true), manualOf('2026-11-01'))).toMatchObject({ valueSource: 'finnhub' });
    });

    it('returns nothing without quote and without entered price', () => {
        expect(chosenPriceOf(AAPL, null, null)).toBeNull();
    });
});

describe('positionHolding with an entered price', () => {
    it('values the position by the entered price, converted to the base currency, and does not flag a missing quote', () => {
        const holding: BareHolding = positionHolding(POSITION, AAPL, chosenPriceOf(AAPL, null, manualOf('2026-11-20')), {
            baseCurrency: 'BRL',
            usdRate: PTAX_RATE
        });

        expect(holding).toMatchObject({
            valueSource: 'manual',
            unitPrice: '200',
            priceCurrency: 'USD',
            priceDate: '2026-11-20',
            nativeValueMinor: 200_000,
            valueMinor: 1_084_000,
            missingQuote: false,
            stale: false
        });
    });

    it('carries the staleness of the entered price', () => {
        const holding: BareHolding = positionHolding(POSITION, AAPL, chosenPriceOf(AAPL, null, manualOf('2026-10-01', true)), {
            baseCurrency: 'BRL',
            usdRate: PTAX_RATE
        });

        expect(holding).toMatchObject({ valueSource: 'manual', stale: true, missingQuote: false });
    });

    it('keeps the market source and flags a missing quote without any price', () => {
        const holding: BareHolding = positionHolding(POSITION, AAPL, null, { baseCurrency: 'BRL', usdRate: PTAX_RATE });

        expect(holding).toMatchObject({ valueSource: 'finnhub', valueMinor: 0, missingQuote: true, unitPrice: null });
    });
});

describe('daily liquidity', () => {
    it('counts Tesouro Selic and no other treasury nor stock', () => {
        expect(isDailyLiquidityTreasury({ assetKind: 'treasury', symbol: 'Tesouro Selic 2029' })).toBe(true);
        expect(isDailyLiquidityTreasury({ assetKind: 'treasury', symbol: 'Tesouro  SELIC 2031' })).toBe(true);
        expect(isDailyLiquidityTreasury({ assetKind: 'treasury', symbol: 'Tesouro IPCA+ 2035' })).toBe(false);
        expect(isDailyLiquidityTreasury({ assetKind: 'treasury', symbol: 'Tesouro Prefixado 2027' })).toBe(false);
        expect(isDailyLiquidityTreasury({ assetKind: 'stock', symbol: 'Tesouro Selic 2029' })).toBe(false);
    });

    it('takes the liquidity of a title as it was registered', () => {
        const context: ValuationContext = { baseCurrency: 'BRL', usdRate: null };
        const title: SourceTitle = {
            id: 'title-1',
            name: 'CDB Liquidez',
            titleKind: 'cdb',
            liquidity: 'daily',
            issuerId: null,
            issuerGroupId: null,
            indexDataMissing: false,
            valueMinor: 100_000,
            currency: 'BRL',
            estimated: false,
            matured: false,
            source: 'curve_cdi',
            asOf: '2026-11-30',
            isSample: false,
            holderUserId: null
        };

        expect(titleHolding(title, context).dailyLiquidity).toBe(true);
        expect(titleHolding({ ...title, liquidity: 'at_maturity' }, context).dailyLiquidity).toBe(false);
        expect(titleHolding({ ...title, liquidity: null }, context).dailyLiquidity).toBe(false);
    });
});

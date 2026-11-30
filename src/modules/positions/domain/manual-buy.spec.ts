import { describe, expect, it } from 'vitest';
import { assertTradeDateNotFuture, manualBuyOf } from './manual-buy';
import { TradeDateInFutureError } from './positions.errors';

describe('manualBuyOf', () => {
    it('builds a plain buy with the gross amount in the minor unit of the asset currency', () => {
        const operation = manualBuyOf({
            assetId: 'asset-1',
            currency: 'USD',
            tradeDate: '2026-11-03',
            quantity: '1.500000',
            unitPrice: '10.10',
            sourceRef: 'manual:1'
        });

        expect(operation).toMatchObject({
            kind: 'buy',
            assetId: 'asset-1',
            tradeDate: '2026-11-03',
            quantity: '1.5',
            unitPrice: '10.1',
            grossMinor: 1515,
            feesMinor: 0,
            currency: 'USD',
            direction: null,
            dayTrade: false,
            historyOnly: false,
            sourceRef: 'manual:1'
        });
    });
});

describe('assertTradeDateNotFuture', () => {
    it('accepts today and refuses tomorrow', () => {
        expect(() => {
            assertTradeDateNotFuture('2026-11-30', '2026-11-30');
        }).not.toThrow();
        expect(() => {
            assertTradeDateNotFuture('2026-12-01', '2026-11-30');
        }).toThrow(TradeDateInFutureError);
    });
});

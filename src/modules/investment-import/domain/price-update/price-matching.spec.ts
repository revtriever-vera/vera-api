import { describe, expect, it } from 'vitest';
import { MatchFacts, matchPrices } from './price-matching';
import { PriceReading } from './price-reading';

const READING: PriceReading = {
    priceDate: '2026-11-27',
    prices: [
        { symbol: 'AAPL', kind: 'us', quantity: '10', price: '230.10', currency: 'USD' },
        { symbol: 'BTC', kind: 'crypto', quantity: '0.1', price: '512300.00', currency: 'BRL' }
    ]
};

function factsOf(overrides: Partial<MatchFacts> = {}): MatchFacts {
    return {
        assets: new Map([
            ['AAPL', { id: 'a-aapl', symbol: 'AAPL' }],
            ['BTC', { id: 'a-btc', symbol: 'BTC' }]
        ]),
        held: new Map([
            ['a-aapl', '10.0000'],
            ['a-btc', '0.10000000']
        ]),
        fresh: new Set(),
        ...overrides
    };
}

describe('matchPrices', () => {
    it('todos os ativos na carteira com a mesma quantidade viram preços a gravar', () => {
        expect(matchPrices(READING, factsOf())).toEqual({
            updates: [
                { assetId: 'a-aapl', symbol: 'AAPL', price: '230.10', currency: 'USD', priceDate: '2026-11-27' },
                { assetId: 'a-btc', symbol: 'BTC', price: '512300.00', currency: 'BRL', priceDate: '2026-11-27' }
            ],
            fresh: []
        });
    });

    it('o ativo com cotação automática fresca sai dos preços a gravar', () => {
        const match = matchPrices(READING, factsOf({ fresh: new Set(['a-aapl']) }));

        expect(match?.updates.map((item) => item.symbol)).toEqual(['BTC']);
        expect(match?.fresh.map((item) => item.symbol)).toEqual(['AAPL']);
    });

    it('sem nada a gravar, a leitura volta à importação', () => {
        expect(matchPrices(READING, factsOf({ fresh: new Set(['a-aapl', 'a-btc']) }))).toBeNull();
    });

    it('ativo fora do catálogo, fora da carteira ou com outra quantidade devolve tudo à importação', () => {
        expect(matchPrices(READING, factsOf({ assets: new Map([['AAPL', { id: 'a-aapl', symbol: 'AAPL' }]]) }))).toBeNull();
        expect(matchPrices(READING, factsOf({ held: new Map([['a-aapl', '10']]) }))).toBeNull();
        expect(
            matchPrices(
                READING,
                factsOf({
                    held: new Map([
                        ['a-aapl', '11'],
                        ['a-btc', '0.1']
                    ])
                })
            )
        ).toBeNull();
    });
});

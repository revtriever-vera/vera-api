import { describe, expect, it } from 'vitest';
import { ForeignPosition, ParsedInvestmentStatement, ParsedOperation } from '../investment-statement.types';
import { PriceReadingRules, priceReadingOf } from './price-reading';

const RULES: PriceReadingRules = {
    today: '2026-11-28',
    maxAgeDays: 365,
    pricePattern: /^\d{1,16}(\.\d{1,10})?$/,
    currencies: new Set(['BRL', 'USD'])
};

function position(overrides: Partial<ForeignPosition>): ForeignPosition {
    return { block: 'equities', symbol: 'AAPL', quantity: '10', price: '230.10', currency: 'USD', ...overrides };
}

function statementOf(positions: readonly ForeignPosition[], overrides: Partial<ParsedInvestmentStatement> = {}): ParsedInvestmentStatement {
    return {
        source: 'model',
        documentType: 'screenshot',
        reportKinds: [],
        currency: 'USD',
        operations: [],
        positionAdjustments: [],
        fixedIncome: [],
        ignored: [],
        rejected: [],
        notes: [],
        foreign: { periodStart: null, periodEnd: '2026-11-27', positions, withholdings: [], cashMovements: [] },
        ...overrides
    };
}

describe('priceReadingOf', () => {
    it('lê ações dos EUA e cripto com preço, na moeda de cada linha e na data do print', () => {
        const reading = priceReadingOf(
            statementOf([
                position({}),
                position({ symbol: 'VOO', quantity: '2', price: '540.00', currency: null }),
                position({ block: 'crypto', symbol: 'BTC', quantity: '0.1', price: '512300.00', currency: 'BRL' })
            ]),
            RULES
        );

        expect(reading).toEqual({
            priceDate: '2026-11-27',
            prices: [
                { symbol: 'AAPL', kind: 'us', quantity: '10', price: '230.10', currency: 'USD' },
                { symbol: 'VOO', kind: 'us', quantity: '2', price: '540.00', currency: 'USD' },
                { symbol: 'BTC', kind: 'crypto', quantity: '0.1', price: '512300.00', currency: 'BRL' }
            ]
        });
    });

    it('sem data no print vale hoje; data futura também vira hoje', () => {
        const noDate: ParsedInvestmentStatement = statementOf([position({})]);
        const undated = { ...noDate, foreign: { ...noDate.foreign, periodEnd: null } } as ParsedInvestmentStatement;
        const future = { ...noDate, foreign: { ...noDate.foreign, periodEnd: '2026-12-10' } } as ParsedInvestmentStatement;

        expect(priceReadingOf(undated, RULES)?.priceDate).toBe('2026-11-28');
        expect(priceReadingOf(future, RULES)?.priceDate).toBe('2026-11-28');
    });

    it('print com mais de um ano não vira preço', () => {
        const base: ParsedInvestmentStatement = statementOf([position({})]);
        const old = { ...base, foreign: { ...base.foreign, periodEnd: '2025-11-27' } } as ParsedInvestmentStatement;

        expect(priceReadingOf(old, RULES)).toBeNull();
    });

    it.each([
        ['sem preço', position({ price: null })],
        ['ticker da B3', position({ symbol: 'PETR4', currency: 'BRL' })],
        ['bloco de renda fixa', position({ block: 'fixed_income' })],
        ['moeda fora de BRL e USD', position({ currency: 'EUR' })],
        ['quantidade zero', position({ quantity: '0' })]
    ])('uma linha %s devolve a leitura à importação', (_label: string, odd: ForeignPosition) => {
        expect(priceReadingOf(statementOf([position({ symbol: 'VOO' }), odd]), RULES)).toBeNull();
    });

    it('leitura com operação, de outra fonte, sem posições ou com símbolo repetido fica na importação', () => {
        const trade = { kind: 'buy', check: undefined } as unknown as ParsedOperation;

        expect(priceReadingOf(statementOf([position({})], { operations: [trade] }), RULES)).toBeNull();
        expect(priceReadingOf(statementOf([position({})], { source: 'b3' }), RULES)).toBeNull();
        expect(priceReadingOf(statementOf([]), RULES)).toBeNull();
        expect(priceReadingOf(statementOf([position({}), position({ quantity: '3' })]), RULES)).toBeNull();
    });

    it('as compras de custo assumido que a foto da carteira gera não tiram a leitura do caminho do preço', () => {
        const snapshot = { kind: 'buy', check: 'assumed_cost' } as unknown as ParsedOperation;

        expect(priceReadingOf(statementOf([position({})], { operations: [snapshot] }), RULES)?.prices).toHaveLength(1);
    });
});

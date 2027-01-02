import { describe, expect, it } from 'vitest';
import { makeTransaction } from '../../../../test/support/spending-factories';
import { CandidatePool } from './cross-source-matcher';
import {
    decide,
    hasChanged,
    isBankConnectionSource,
    isFileSource,
    needsRecategorization,
    plan,
    PlanContext,
    RowCandidate,
    toCandidate
} from './ingestion-planner';
import { PreparedTransaction, Transaction, TransactionSource } from './transactions.types';

function prepared(overrides: Partial<PreparedTransaction> = {}): PreparedTransaction {
    return {
        externalId: 'pluggy:1',
        date: '2026-09-10',
        amountMinor: -5000,
        description: 'COMPRA',
        normalizedDescription: 'COMPRA',
        counterpartyName: null,
        counterpartyKey: null,
        providerCategoryId: null,
        installmentNumber: null,
        installmentTotal: null,
        chosenCategoryId: null,
        ...overrides
    };
}

function context(source: TransactionSource, overrides: Partial<PlanContext> = {}, candidates: Transaction[] = []): PlanContext {
    let next: number = 0;
    return {
        source,
        existing: new Map<string, Transaction>(),
        absorbedByExternalId: new Map<string, Transaction>(),
        pool: new CandidatePool<RowCandidate>(candidates.map((row: Transaction): RowCandidate => toCandidate(row))),
        newId: (): string => {
            next += 1;
            return `new-${String(next)}`;
        },
        ...overrides
    };
}

describe('hasChanged e needsRecategorization', () => {
    const row: Transaction = makeTransaction({ externalId: 'pluggy:1' });

    it('linha idêntica não mudou', () => {
        expect(hasChanged(row, prepared())).toBe(false);
    });

    it.each([
        ['data', { date: '2026-09-11' }],
        ['valor', { amountMinor: -5001 }],
        ['descrição', { description: 'OUTRA' }],
        ['categoria do provedor', { providerCategoryId: '10000000' }],
        ['favorecido', { counterpartyName: 'Maria' }],
        ['chave do favorecido', { counterpartyKey: 'k'.repeat(64) }]
    ])('mudança de %s conta como mudança', (_label: string, overrides: Partial<PreparedTransaction>) => {
        expect(hasChanged(row, prepared(overrides))).toBe(true);
    });

    it('só descrição ou categoria do provedor pedem nova categorização, e nunca em linha do usuário', () => {
        expect(needsRecategorization(row, prepared({ description: 'OUTRA' }))).toBe(true);
        expect(needsRecategorization(row, prepared({ providerCategoryId: '10000000' }))).toBe(true);
        expect(needsRecategorization(row, prepared({ amountMinor: -9999 }))).toBe(false);
        expect(needsRecategorization(makeTransaction({ categorySource: 'user' }), prepared({ description: 'OUTRA' }))).toBe(false);
    });
});

describe('decide', () => {
    it('linha existente sem mudança é unchanged e com mudança é update', () => {
        const row: Transaction = makeTransaction({ externalId: 'pluggy:1' });
        const existing: Map<string, Transaction> = new Map<string, Transaction>([['pluggy:1', row]]);

        expect(decide(prepared(), context('pluggy', { existing }))).toEqual({ kind: 'unchanged' });
        expect(decide(prepared({ description: 'NOVA' }), context('pluggy', { existing }))).toEqual({
            kind: 'update',
            row,
            recategorize: true
        });
        expect(decide(prepared({ amountMinor: -1 }), context('pluggy', { existing }))).toEqual({
            kind: 'update',
            row,
            recategorize: false
        });
    });

    it('arquivo já absorvido é duplicata e só vale para fontes de arquivo', () => {
        const row: Transaction = makeTransaction({ id: 'p9', absorbedExternalId: 'ofx:9' });
        const absorbedByExternalId: Map<string, Transaction> = new Map<string, Transaction>([['ofx:9', row]]);

        expect(decide(prepared({ externalId: 'ofx:9' }), context('ofx', { absorbedByExternalId }))).toEqual({ kind: 'duplicate' });
        expect(decide(prepared({ externalId: 'ofx:9' }), context('pluggy', { absorbedByExternalId })).kind).toBe('insert');
        expect(decide(prepared({ externalId: 'ofx:9' }), context('bank_connection', { absorbedByExternalId })).kind).toBe('insert');
    });

    it('arquivo chegando casa com a linha da conexão bancária e a absorve', () => {
        const target: Transaction = makeTransaction({ id: 'p1', amountMinor: '-5000', date: new Date(2026, 8, 11) });

        const decision = decide(prepared({ externalId: 'ofx:1' }), context('ofx', {}, [target]));

        expect(decision).toEqual({ kind: 'absorb', target });
    });

    it('arquivo chegando casa com linha de outro arquivo de mesma descrição e vira duplicate sem descartar linha ambígua', () => {
        const ofxRow: Transaction = makeTransaction({
            id: 'f1',
            source: 'ofx',
            amountMinor: '-3250',
            date: new Date(2026, 8, 9),
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP'
        });

        const matching = prepared({
            externalId: 'csv:1',
            date: '2026-09-10',
            amountMinor: -3250,
            description: 'Uber do Brasil',
            normalizedDescription: 'UBER DO BRASIL'
        });
        const ambiguous = prepared({
            externalId: 'csv:2',
            date: '2026-09-09',
            amountMinor: -3250,
            description: 'Farmácia São Paulo',
            normalizedDescription: 'FARMACIA SAO PAULO'
        });

        expect(decide(matching, context('csv', {}, [ofxRow]))).toEqual({ kind: 'duplicate' });
        expect(decide(ambiguous, context('csv', {}, [ofxRow]))).toEqual({ kind: 'insert', id: 'new-1', similarTo: ofxRow });
    });

    it('pluggy ou bank_connection chegando casa com a linha de arquivo e a substitui', () => {
        const file: Transaction = makeTransaction({ id: 'f1', source: 'ofx', amountMinor: '-5000' });

        expect(decide(prepared(), context('pluggy', {}, [file]))).toEqual({ kind: 'supersede', id: 'new-1', file });
        expect(decide(prepared({ externalId: 'malvo:1' }), context('bank_connection', {}, [file]))).toEqual({
            kind: 'supersede',
            id: 'new-1',
            file
        });
    });

    it('sem par insere com id novo e similarTo nulo', () => {
        expect(decide(prepared(), context('pluggy'))).toEqual({ kind: 'insert', id: 'new-1', similarTo: null });
        expect(decide(prepared(), context('sample'))).toEqual({ kind: 'insert', id: 'new-1', similarTo: null });
    });
});

describe('plan', () => {
    it('casa um a um na ordem do lote', () => {
        const only: Transaction = makeTransaction({ id: 'p1', amountMinor: '-5000' });
        const items: PreparedTransaction[] = [prepared({ externalId: 'ofx:a' }), prepared({ externalId: 'ofx:b' })];

        const planned = plan(items, context('ofx', {}, [only]));

        expect(planned.map((entry) => entry.decision.kind)).toEqual(['absorb', 'insert']);
    });

    it('em sobreposição parcial pela esquerda, data exata casa antes de um dia de diferença e não perde o dia anterior', () => {
        const existingD11: Transaction = makeTransaction({
            id: 'f11',
            source: 'ofx',
            date: new Date(2026, 8, 11),
            amountMinor: '-500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const existingD12: Transaction = makeTransaction({
            id: 'f12',
            source: 'ofx',
            date: new Date(2026, 8, 12),
            amountMinor: '-500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const items: PreparedTransaction[] = [
            prepared({ externalId: 'csv:10', date: '2026-09-10', amountMinor: -500, description: 'CAFE', normalizedDescription: 'CAFE' }),
            prepared({ externalId: 'csv:11', date: '2026-09-11', amountMinor: -500, description: 'CAFE', normalizedDescription: 'CAFE' })
        ];

        const planned = plan(items, context('csv', {}, [existingD11, existingD12]));

        expect(planned.map((entry) => entry.decision.kind)).toEqual(['insert', 'duplicate']);
        expect(planned[0]?.decision).toMatchObject({ kind: 'insert', similarTo: null });
    });

    it('linha já casada por externalId sai da piscina para que uma nova ocorrência igual no mesmo dia entre', () => {
        const cafe1: Transaction = makeTransaction({
            id: 'c1',
            source: 'csv',
            externalId: 'csv:h0',
            date: new Date(2026, 8, 10),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const existing: Map<string, Transaction> = new Map<string, Transaction>([['csv:h0', cafe1]]);
        const items: PreparedTransaction[] = [
            prepared({ externalId: 'csv:h0', date: '2026-09-10', amountMinor: -1500, description: 'CAFE', normalizedDescription: 'CAFE' }),
            prepared({ externalId: 'csv:h1', date: '2026-09-10', amountMinor: -1500, description: 'CAFE', normalizedDescription: 'CAFE' })
        ];

        const planned = plan(items, context('csv', { existing }, [cafe1]));

        expect(planned.map((entry) => entry.decision.kind)).toEqual(['unchanged', 'insert']);
        expect(planned[1]?.decision).toMatchObject({ kind: 'insert', similarTo: null });
    });

    it('desempata duas compras com datas trocadas em um dia pela descrição', () => {
        const uber: Transaction = makeTransaction({
            id: 'f1',
            source: 'ofx',
            date: new Date(2026, 8, 10),
            amountMinor: '-5000',
            description: 'UBER *TRIP',
            normalizedDescription: 'UBER TRIP'
        });
        const drogasil: Transaction = makeTransaction({
            id: 'f2',
            source: 'ofx',
            date: new Date(2026, 8, 11),
            amountMinor: '-5000',
            description: 'DROGASIL',
            normalizedDescription: 'DROGASIL'
        });
        const items: PreparedTransaction[] = [
            prepared({
                externalId: 'csv:a',
                date: '2026-09-10',
                amountMinor: -5000,
                description: 'DROGASIL FILIAL 2',
                normalizedDescription: 'DROGASIL FILIAL 2'
            }),
            prepared({
                externalId: 'csv:b',
                date: '2026-09-11',
                amountMinor: -5000,
                description: 'UBER DO BRASIL',
                normalizedDescription: 'UBER DO BRASIL'
            })
        ];

        const planned = plan(items, context('csv', {}, [uber, drogasil]));

        expect(planned.map((entry) => entry.decision.kind)).toEqual(['duplicate', 'duplicate']);
    });

    it('reconhece fontes de arquivo e de conexão bancária', () => {
        expect(isFileSource('ofx')).toBe(true);
        expect(isFileSource('csv')).toBe(true);
        expect(isFileSource('model')).toBe(true);
        expect(isFileSource('pluggy')).toBe(false);
        expect(isFileSource('bank_connection')).toBe(false);
        expect(isFileSource('sample')).toBe(false);
        expect(isBankConnectionSource('pluggy')).toBe(true);
        expect(isBankConnectionSource('bank_connection')).toBe(true);
        expect(isBankConnectionSource('ofx')).toBe(false);
        expect(isBankConnectionSource('sample')).toBe(false);
    });
});

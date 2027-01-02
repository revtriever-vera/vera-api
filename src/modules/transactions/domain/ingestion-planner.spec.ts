import { describe, expect, it } from 'vitest';
import { makeTransaction, makeTransactionSnapshot } from '../../../../test/support/spending-factories';
import { CandidatePool } from './cross-source-matcher';
import {
    decide,
    hasChanged,
    isBankConnectionSource,
    isFileSource,
    LinkedRow,
    needsRecategorization,
    plan,
    PlanContext,
    rangeOf,
    RowCandidate,
    toCandidate
} from './ingestion-planner';
import { DateRange, PreparedTransaction, Transaction, TransactionSource } from './transactions.types';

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

function context(
    source: TransactionSource,
    overrides: Partial<PlanContext> = {},
    candidates: Transaction[] = [],
    importPeriod: DateRange | null = null
): PlanContext {
    let next: number = 0;
    return {
        source,
        existing: new Map<string, Transaction>(),
        absorbedByExternalId: new Map<string, Transaction>(),
        linkedByExternalId: new Map<string, readonly LinkedRow[]>(),
        pool: new CandidatePool<RowCandidate>(candidates.map((row: Transaction): RowCandidate => toCandidate(row, importPeriod))),
        batchRange: null,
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

    it('arquivo chegando casa com a linha da conexão bancária mesmo fora do período ou com outra descrição', () => {
        const target: Transaction = makeTransaction({
            id: 'p1',
            amountMinor: '-5000',
            date: new Date(2026, 8, 11),
            description: 'PAG*ESTABELECIMENTO',
            normalizedDescription: 'PAG ESTABELECIMENTO'
        });

        const decision = decide(
            prepared({ externalId: 'ofx:1', date: '2026-09-10', description: 'LOJA DIFERENTE', normalizedDescription: 'LOJA DIFERENTE' }),
            context('ofx', { batchRange: { fromDate: '2026-09-01', toDate: '2026-09-10' } }, [target])
        );

        expect(decision).toEqual({ kind: 'absorb', target });
    });

    it('arquivo chegando casa com linha de outro arquivo com nome cortado dentro do período e não descarta descrição diferente', () => {
        const ofxRow: Transaction = makeTransaction({
            id: 'f1',
            source: 'ofx',
            amountMinor: '-3250',
            date: new Date(2026, 8, 9),
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP'
        });
        const period = { fromDate: '2026-09-01', toDate: '2026-09-30' };
        const matching = prepared({
            externalId: 'csv:1',
            date: '2026-09-10',
            amountMinor: -3250,
            description: 'Uber',
            normalizedDescription: 'UBER'
        });
        const ambiguous = prepared({
            externalId: 'csv:2',
            date: '2026-09-09',
            amountMinor: -3250,
            description: 'Farmácia São Paulo',
            normalizedDescription: 'FARMACIA SAO PAULO'
        });

        expect(decide(matching, context('csv', { batchRange: period }, [ofxRow], period))).toEqual({ kind: 'duplicate' });
        expect(decide(ambiguous, context('csv', { batchRange: period }, [ofxRow], period))).toEqual({
            kind: 'insert',
            id: 'new-1',
            similarTo: ofxRow
        });
    });

    it('pluggy ou bank_connection chegando casa com a linha de arquivo como antes desta branch', () => {
        const file: Transaction = makeTransaction({
            id: 'f1',
            source: 'ofx',
            date: new Date(2026, 8, 9),
            amountMinor: '-5000',
            description: 'OUTRA DESCRICAO',
            normalizedDescription: 'OUTRA DESCRICAO'
        });

        expect(decide(prepared({ date: '2026-09-10' }), context('pluggy', {}, [file]))).toEqual({ kind: 'supersede', id: 'new-1', file });
        expect(decide(prepared({ externalId: 'malvo:1', date: '2026-09-10' }), context('bank_connection', {}, [file]))).toEqual({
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

        const planned = plan(items, context('ofx', { batchRange: rangeOf(items) }, [only]));

        expect(planned.map((entry) => entry.decision.kind)).toEqual(['absorb', 'insert']);
    });

    it('virada de mês: PADARIA CENTRAL em 31/12 (dezembro) e 01/01 (janeiro) entra como nova e volta em similar', () => {
        const dec31Ofx: Transaction = makeTransaction({
            id: 'dec-31-ofx',
            source: 'ofx',
            externalId: 'ofx:dec31',
            date: new Date(2026, 11, 31),
            amountMinor: '-1500',
            description: 'PADARIA CENTRAL',
            normalizedDescription: 'PADARIA CENTRAL'
        });
        const dec31Csv: Transaction = makeTransaction({
            id: 'dec-31-csv',
            source: 'csv',
            externalId: 'csv:dec31',
            date: new Date(2026, 11, 31),
            amountMinor: '-1500',
            description: 'PADARIA CENTRAL',
            normalizedDescription: 'PADARIA CENTRAL'
        });
        const janItems: PreparedTransaction[] = [
            prepared({
                externalId: 'jan:1',
                date: '2027-01-01',
                amountMinor: -1500,
                description: 'PADARIA CENTRAL',
                normalizedDescription: 'PADARIA CENTRAL'
            }),
            prepared({
                externalId: 'jan:2',
                date: '2027-01-31',
                amountMinor: -9900,
                description: 'MERCADO',
                normalizedDescription: 'MERCADO'
            })
        ];

        const decPeriod: DateRange = { fromDate: '2026-12-01', toDate: '2026-12-31' };
        const ofxPlanned = plan(janItems, context('ofx', { batchRange: rangeOf(janItems) }, [dec31Ofx], decPeriod));
        const csvPlanned = plan(janItems, context('csv', { batchRange: rangeOf(janItems) }, [dec31Csv], decPeriod));

        expect(ofxPlanned[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: dec31Ofx });
        expect(csvPlanned[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: dec31Csv });
    });

    it('com 1 dia de diferença entre arquivos exige cobertura mútua dos períodos e sem período conhecido entra como novo em similar', () => {
        const dec31: Transaction = makeTransaction({
            id: 'dec-31',
            source: 'csv',
            externalId: 'csv:dec31',
            date: new Date(2026, 11, 31),
            amountMinor: '-1500',
            description: 'PADARIA CENTRAL',
            normalizedDescription: 'PADARIA CENTRAL'
        });
        const jan01: PreparedTransaction = prepared({
            externalId: 'csv:jan01',
            date: '2027-01-01',
            amountMinor: -1500,
            description: 'PADARIA CENTRAL',
            normalizedDescription: 'PADARIA CENTRAL'
        });
        const janItems: PreparedTransaction[] = [
            prepared({
                externalId: 'csv:parcela',
                date: '2026-11-15',
                amountMinor: -12000,
                description: 'LOJA SUL - Parcela 3/6',
                normalizedDescription: 'LOJA SUL PARCELA 3 6'
            }),
            jan01
        ];
        const stretchedIncoming: DateRange | null = rangeOf(janItems);
        const storedOnlyDec: DateRange = { fromDate: '2026-12-31', toDate: '2026-12-31' };
        const storedCoversBoth: DateRange = { fromDate: '2026-12-31', toDate: '2027-01-05' };

        const blockedByStored = plan(janItems, context('csv', { batchRange: stretchedIncoming }, [dec31], storedOnlyDec));
        expect(blockedByStored[1]?.decision).toEqual({ kind: 'insert', id: 'new-2', similarTo: dec31 });

        const blockedByUnknown = plan(janItems, context('csv', { batchRange: stretchedIncoming }, [dec31], null));
        expect(blockedByUnknown[1]?.decision).toEqual({ kind: 'insert', id: 'new-2', similarTo: dec31 });

        const blockedByIncoming = plan(
            [jan01],
            context('csv', { batchRange: { fromDate: '2027-01-01', toDate: '2027-01-31' } }, [dec31], storedCoversBoth)
        );
        expect(blockedByIncoming[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: dec31 });

        const mutual = plan(janItems, context('csv', { batchRange: stretchedIncoming }, [dec31], storedCoversBoth));
        expect(mutual[1]?.decision).toEqual({ kind: 'duplicate' });
    });

    it('par do próprio dia (arquivo ou banco ainda não ligado) vem antes de qualquer par do dia vizinho', () => {
        const bankDay10Absorbed: Transaction = makeTransaction({
            id: 'b10',
            source: 'bank_connection',
            externalId: 'malvo:10',
            absorbedExternalId: 'ofx:10',
            absorbedImportId: 'imp-ofx',
            date: new Date(2026, 8, 10),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const bankDay11Open: Transaction = makeTransaction({
            id: 'b11',
            source: 'bank_connection',
            externalId: 'malvo:11',
            absorbedExternalId: null,
            date: new Date(2026, 8, 11),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const items: PreparedTransaction[] = [
            prepared({ externalId: 'csv:11', date: '2026-09-11', amountMinor: -1500, description: 'CAFE', normalizedDescription: 'CAFE' }),
            prepared({ externalId: 'csv:12', date: '2026-09-12', amountMinor: -1500, description: 'TAXI', normalizedDescription: 'TAXI' })
        ];
        const widePeriod: DateRange = { fromDate: '2026-09-01', toDate: '2026-09-30' };
        const pool: CandidatePool<RowCandidate> = new CandidatePool<RowCandidate>([
            toCandidate(bankDay10Absorbed, widePeriod),
            toCandidate(bankDay11Open, null)
        ]);

        const planned = plan(items, context('csv', { pool, batchRange: widePeriod }));

        expect(planned[0]?.decision).toEqual({ kind: 'absorb', target: bankDay11Open });
        expect(planned[1]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: null });
    });

    it('nomes curtos diferentes no mesmo dia e valor (ANA LI e ANA WU) entram como novos em similar', () => {
        const anaLi: Transaction = makeTransaction({
            id: 'pix-li',
            source: 'ofx',
            externalId: 'ofx:li',
            date: new Date(2026, 8, 10),
            amountMinor: '-10000',
            description: 'PIX ENVIADO ANA LI',
            normalizedDescription: 'ANA LI'
        });
        const anaWu: PreparedTransaction = prepared({
            externalId: 'csv:wu',
            date: '2026-09-10',
            amountMinor: -10000,
            description: 'PIX ENVIADO ANA WU',
            normalizedDescription: 'ANA WU'
        });

        const planned = plan([anaWu], context('csv', { batchRange: rangeOf([anaWu]) }, [anaLi], rangeOf([anaWu])));

        expect(planned[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: anaLi });
    });

    it('OFX com PIX ANA e CSV com PIX e PIX ANA no mesmo dia e valor reserva descrição igual e fica com dois lançamentos', () => {
        const pixAna: Transaction = makeTransaction({
            id: 'ofx-pix-ana',
            source: 'ofx',
            externalId: 'ofx:ana',
            date: new Date(2026, 8, 10),
            amountMinor: '-10000',
            description: 'PIX ANA',
            normalizedDescription: 'PIX ANA'
        });
        const items: PreparedTransaction[] = [
            prepared({ externalId: 'csv:1', date: '2026-09-10', amountMinor: -10000, description: 'PIX', normalizedDescription: 'PIX' }),
            prepared({
                externalId: 'csv:2',
                date: '2026-09-10',
                amountMinor: -10000,
                description: 'PIX ANA',
                normalizedDescription: 'PIX ANA'
            })
        ];

        const planned = plan(items, context('csv', { batchRange: rangeOf(items) }, [pixAna], rangeOf(items)));

        expect(planned[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: null });
        expect(planned[1]?.decision).toEqual({ kind: 'duplicate' });
    });

    it('par de descrição igual é reservado antes do par parcial no mesmo dia e no dia vizinho', () => {
        const uberTrip: Transaction = makeTransaction({
            id: 'ofx-uber',
            source: 'ofx',
            externalId: 'ofx:uber',
            date: new Date(2026, 8, 10),
            amountMinor: '-3250',
            description: 'UBER *TRIP',
            normalizedDescription: 'UBER TRIP'
        });
        const sameDayItems: PreparedTransaction[] = [
            prepared({ externalId: 'csv:a', date: '2026-09-10', amountMinor: -3250, description: 'Uber', normalizedDescription: 'UBER' }),
            prepared({
                externalId: 'csv:b',
                date: '2026-09-10',
                amountMinor: -3250,
                description: 'Uber *Trip',
                normalizedDescription: 'UBER TRIP'
            })
        ];
        const sameDay = plan(sameDayItems, context('csv', { batchRange: rangeOf(sameDayItems) }, [uberTrip], rangeOf(sameDayItems)));
        expect(sameDay[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: null });
        expect(sameDay[1]?.decision).toEqual({ kind: 'duplicate' });

        const widePeriod: DateRange = { fromDate: '2026-09-01', toDate: '2026-09-30' };
        const nextDayItems: PreparedTransaction[] = [
            prepared({ externalId: 'csv:c', date: '2026-09-11', amountMinor: -3250, description: 'Uber', normalizedDescription: 'UBER' }),
            prepared({
                externalId: 'csv:d',
                date: '2026-09-11',
                amountMinor: -3250,
                description: 'Uber *Trip',
                normalizedDescription: 'UBER TRIP'
            })
        ];
        const nextDay = plan(nextDayItems, context('csv', { batchRange: widePeriod }, [uberTrip], widePeriod));
        expect(nextDay[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: null });
        expect(nextDay[1]?.decision).toEqual({ kind: 'duplicate' });
    });

    it('OFX com um café seguido de OFX com dois cafés e FITIDs novos casa o primeiro e insere o segundo', () => {
        const firstCafe: Transaction = makeTransaction({
            id: 'c1',
            source: 'ofx',
            externalId: 'ofx:f1',
            date: new Date(2026, 8, 10),
            amountMinor: '-1500',
            description: 'CAFE CENTRAL',
            normalizedDescription: 'CAFE CENTRAL'
        });
        const items: PreparedTransaction[] = [
            prepared({
                externalId: 'ofx:f2',
                date: '2026-09-10',
                amountMinor: -1500,
                description: 'CAFE CENTRAL',
                normalizedDescription: 'CAFE CENTRAL'
            }),
            prepared({
                externalId: 'ofx:f3',
                date: '2026-09-10',
                amountMinor: -1500,
                description: 'CAFE CENTRAL',
                normalizedDescription: 'CAFE CENTRAL'
            })
        ];

        const planned = plan(items, context('ofx', { batchRange: rangeOf(items) }, [firstCafe], rangeOf(items)));

        expect(planned.map((entry) => entry.decision.kind)).toEqual(['duplicate', 'insert']);
        expect(planned[1]?.decision).toMatchObject({ kind: 'insert', similarTo: null });
    });

    it('mesmo dia e valor com PIX para pessoas diferentes de mesmo sobrenome entra como nova e volta em similar', () => {
        const joao: Transaction = makeTransaction({
            id: 'pix-joao',
            source: 'ofx',
            externalId: 'ofx:joao',
            date: new Date(2026, 8, 10),
            amountMinor: '-10000',
            description: 'PIX ENVIADO JOAO SILVA',
            normalizedDescription: 'JOAO SILVA'
        });
        const maria: PreparedTransaction = prepared({
            externalId: 'csv:maria',
            date: '2026-09-10',
            amountMinor: -10000,
            description: 'PIX ENVIADO MARIA SILVA',
            normalizedDescription: 'MARIA SILVA'
        });

        const planned = plan([maria], context('csv', { batchRange: rangeOf([maria]) }, [joao]));

        expect(planned[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: joao });
    });

    it('mesmo dia e valor com estabelecimentos de mesma rede e unidade diferente entra como nova e volta em similar', () => {
        const centro: Transaction = makeTransaction({
            id: 'shell-centro',
            source: 'ofx',
            externalId: 'ofx:centro',
            date: new Date(2026, 8, 10),
            amountMinor: '-20000',
            description: 'POSTO SHELL CENTRO',
            normalizedDescription: 'POSTO SHELL CENTRO'
        });
        const aeroporto: PreparedTransaction = prepared({
            externalId: 'csv:aeroporto',
            date: '2026-09-10',
            amountMinor: -20000,
            description: 'POSTO SHELL AEROPORTO',
            normalizedDescription: 'POSTO SHELL AEROPORTO'
        });

        const planned = plan([aeroporto], context('csv', { batchRange: rangeOf([aeroporto]) }, [centro]));

        expect(planned[0]?.decision).toEqual({ kind: 'insert', id: 'new-1', similarTo: centro });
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

        const planned = plan(items, context('csv', { batchRange: rangeOf(items) }, [existingD11, existingD12]));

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

        const planned = plan(items, context('csv', { existing, batchRange: rangeOf(items) }, [cafe1]));

        expect(planned.map((entry) => entry.decision.kind)).toEqual(['unchanged', 'insert']);
        expect(planned[1]?.decision).toMatchObject({ kind: 'insert', similarTo: null });
    });

    it('desempata duas compras com datas trocadas em um dia dentro do período pela descrição', () => {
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
                description: 'UBER',
                normalizedDescription: 'UBER'
            })
        ];

        const period: DateRange | null = rangeOf(items);
        const planned = plan(items, context('csv', { batchRange: period }, [uber, drogasil], period));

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

    it('plan expõe a linha casada em unchanged e duplicate, e nulo em insert', () => {
        const existingRow: Transaction = makeTransaction({
            id: 'tx-exact',
            source: 'ofx',
            externalId: 'ofx:1',
            date: new Date(2026, 8, 10),
            amountMinor: '-5000',
            description: 'COMPRA',
            normalizedDescription: 'COMPRA'
        });
        const crossRow: Transaction = makeTransaction({
            id: 'tx-cross',
            source: 'ofx',
            externalId: 'ofx:2',
            date: new Date(2026, 8, 10),
            amountMinor: '-3250',
            description: 'UBER *TRIP',
            normalizedDescription: 'UBER TRIP'
        });
        const items: PreparedTransaction[] = [
            prepared({
                externalId: 'ofx:1',
                date: '2026-09-10',
                amountMinor: -5000,
                description: 'COMPRA',
                normalizedDescription: 'COMPRA'
            }),
            prepared({ externalId: 'csv:2', date: '2026-09-10', amountMinor: -3250, description: 'Uber', normalizedDescription: 'UBER' }),
            prepared({ externalId: 'csv:3', date: '2026-09-10', amountMinor: -9900, description: 'NOVA', normalizedDescription: 'NOVA' })
        ];

        const planned = plan(
            items,
            context(
                'csv',
                { existing: new Map([['ofx:1', existingRow]]), batchRange: rangeOf(items) },
                [existingRow, crossRow],
                rangeOf(items)
            )
        );

        expect(planned[0]?.matched).toBe(existingRow);
        expect(planned[1]?.matched).toBe(crossRow);
        expect(planned[2]?.matched).toBeNull();
    });

    it('cada linha gravada só pode ser usada uma vez por arquivo: identidade direta vence vínculo e o que sobra vira inserção', () => {
        const cafeRow: Transaction = makeTransaction({
            id: 'tx-cafe',
            source: 'ofx',
            externalId: 'ofx:F0',
            date: new Date(2026, 8, 11),
            amountMinor: '-500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const linkF1: LinkedRow = {
            row: cafeRow,
            snapshot: makeTransactionSnapshot({
                source: 'ofx',
                externalId: 'ofx:F1',
                date: '2026-09-11',
                amountMinor: -500,
                description: 'CAFE',
                normalizedDescription: 'CAFE'
            })
        };
        const items: PreparedTransaction[] = [
            prepared({ externalId: 'ofx:F1', date: '2026-09-11', amountMinor: -500, description: 'CAFE', normalizedDescription: 'CAFE' }),
            prepared({ externalId: 'ofx:F0', date: '2026-09-11', amountMinor: -500, description: 'CAFE', normalizedDescription: 'CAFE' })
        ];

        const planned = plan(
            items,
            context(
                'ofx',
                {
                    existing: new Map([['ofx:F0', cafeRow]]),
                    linkedByExternalId: new Map([['ofx:F1', [linkF1]]]),
                    batchRange: rangeOf(items)
                },
                [cafeRow],
                rangeOf(items)
            )
        );

        expect(planned[0]?.decision.kind).toBe('insert');
        expect(planned[1]?.decision).toEqual({ kind: 'unchanged' });
        expect(planned[1]?.matched).toBe(cafeRow);
    });

    it('vínculo entre arquivos vira atualização quando o conteúdo mudou em relação ao vínculo e preserva categoria do usuário', () => {
        const csvRow: Transaction = makeTransaction({
            id: 'tx-1',
            source: 'csv',
            externalId: 'csv:h1',
            date: new Date(2026, 8, 11),
            amountMinor: '-5000',
            description: 'RESTAURANTE',
            normalizedDescription: 'RESTAURANTE',
            categorySource: 'user',
            categoryId: 'cat-user'
        });
        const linkOfx: LinkedRow = {
            row: csvRow,
            snapshot: makeTransactionSnapshot({
                source: 'ofx',
                externalId: 'ofx:F0',
                date: '2026-09-11',
                amountMinor: -5000,
                description: 'RESTAURANTE',
                normalizedDescription: 'RESTAURANTE'
            })
        };
        const uberRow: Transaction = makeTransaction({
            id: 'tx-uber',
            source: 'csv',
            externalId: 'csv:b',
            date: new Date(2026, 8, 10),
            amountMinor: '-3250',
            description: 'UBER TRIP',
            normalizedDescription: 'UBER TRIP'
        });
        const linkUber: LinkedRow = {
            row: uberRow,
            snapshot: makeTransactionSnapshot({
                source: 'csv',
                externalId: 'csv:c',
                date: '2026-09-10',
                amountMinor: -3250,
                description: 'UBER DO BRASIL',
                normalizedDescription: 'UBER DO BRASIL'
            })
        };

        const updated = decide(
            prepared({
                externalId: 'ofx:F0',
                date: '2026-09-11',
                amountMinor: -5500,
                description: 'MERCADO',
                normalizedDescription: 'MERCADO'
            }),
            context('ofx', { linkedByExternalId: new Map([['ofx:F0', [linkOfx]]]) })
        );
        const unchangedLink = decide(
            prepared({
                externalId: 'csv:c',
                date: '2026-09-10',
                amountMinor: -3250,
                description: 'UBER DO BRASIL',
                normalizedDescription: 'UBER DO BRASIL'
            }),
            context('csv', { linkedByExternalId: new Map([['csv:c', [linkUber]]]) })
        );

        expect(updated).toEqual({ kind: 'update', row: csvRow, recategorize: false });
        expect(unchangedLink).toEqual({ kind: 'duplicate' });
    });
});

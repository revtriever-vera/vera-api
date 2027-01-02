import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    makeFinancialAccount,
    makeIngestionResult,
    makeTransaction,
    makeTransactionImport,
    makeTransactionImportChange,
    makeTransactionSnapshot
} from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { TransactionCategorizerService } from '../../spending-categories/services/transaction-categorizer.service';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { ImportNotFoundError } from '../domain/transactions.errors';
import { DateRange, FinancialAccount, IncomingTransaction, NewTransaction, Transaction } from '../domain/transactions.types';
import { TransactionIngestionService } from './transaction-ingestion.service';
import { TransactionPreparerService } from './transaction-preparer.service';
import { TransactionsChangedService } from './transactions-changed.service';
import { TransactionsLogService } from './transactions-log.service';
import { TransactionsMetricsService } from './transactions-metrics.service';

const KEY: string = 'f'.repeat(64);

interface Built {
    readonly service: TransactionIngestionService;
    readonly domain: Record<string, ReturnType<typeof vi.fn>>;
    readonly imports: Record<string, ReturnType<typeof vi.fn>>;
    readonly categorize: ReturnType<typeof vi.fn>;
    readonly lock: ReturnType<typeof vi.fn>;
    readonly ingested: ReturnType<typeof vi.fn>;
    readonly metricsIngested: ReturnType<typeof vi.fn>;
    readonly newTransactions: ReturnType<typeof vi.fn>;
    readonly sha256Hex: ReturnType<typeof vi.fn>;
    readonly notify: ReturnType<typeof vi.fn>;
}

interface Overrides {
    readonly existing?: Transaction[];
    readonly absorbing?: Transaction[];
    readonly fileRows?: Transaction[];
    readonly providerRows?: Transaction[];
    readonly importPeriods?: ReadonlyMap<string, DateRange>;
    readonly insertConflict?: boolean;
}

function incoming(externalId: string, overrides: Partial<IncomingTransaction> = {}): IncomingTransaction {
    return { externalId, date: '2026-09-10', amountMinor: -5000, currency: 'BRL', description: 'Compra', ...overrides };
}

function build(account: FinancialAccount, overrides: Overrides = {}): Built {
    const lock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(account);
    const domain: Record<string, ReturnType<typeof vi.fn>> = {
        findByExternalIds: vi.fn().mockResolvedValue(overrides.existing ?? []),
        findAbsorbing: vi.fn().mockResolvedValue(overrides.absorbing ?? []),
        listByIds: vi.fn().mockResolvedValue([]),
        fileRows: vi.fn().mockResolvedValue(overrides.fileRows ?? []),
        providerRows: vi.fn().mockResolvedValue(overrides.providerRows ?? []),
        insertMany: vi
            .fn()
            .mockImplementation((rows: NewTransaction[]) =>
                Promise.resolve(overrides.insertConflict === true ? [] : rows.map((row: NewTransaction) => row.externalId))
            ),
        assertRoomFor: vi.fn().mockResolvedValue(undefined),
        markAbsorbed: vi.fn().mockResolvedValue(undefined),
        markSuperseded: vi.fn().mockResolvedValue(undefined),
        patch: vi.fn().mockResolvedValue(undefined),
        newId: vi.fn().mockImplementation(() => `new-${String(Math.random())}`)
    };
    const imports: Record<string, ReturnType<typeof vi.fn>> = {
        requireOpen: vi.fn().mockResolvedValue(makeTransactionImport({ id: 'imp-1', status: 'processing' })),
        periodsByIds: vi.fn().mockResolvedValue(overrides.importPeriods ?? new Map<string, DateRange>()),
        findChangeLinksByExternalIds: vi.fn().mockResolvedValue([]),
        recordChanges: vi.fn().mockResolvedValue(undefined)
    };
    const categorize: ReturnType<typeof vi.fn> = vi
        .fn()
        .mockImplementation((inputs: unknown[]) =>
            Promise.resolve(inputs.map(() => ({ categoryId: 'cat-1', source: 'dictionary', ruleId: null })))
        );
    const ingested: ReturnType<typeof vi.fn> = vi.fn();
    const metricsIngested: ReturnType<typeof vi.fn> = vi.fn();
    const newTransactions: ReturnType<typeof vi.fn> = vi.fn();
    const sha256Hex: ReturnType<typeof vi.fn> = vi.fn().mockReturnValue(KEY);
    const notify: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const preparer: TransactionPreparerService = new TransactionPreparerService(
        { normalize: (text: string): string => text.toUpperCase() },
        { sha256Hex }
    );
    const service: TransactionIngestionService = new TransactionIngestionService(
        { require: vi.fn().mockResolvedValue(account), lock } as unknown as FinancialAccountDomain,
        domain as unknown as TransactionDomain,
        imports as unknown as TransactionImportDomain,
        { categorizeMany: categorize, previewMany: categorize } as unknown as TransactionCategorizerService,
        preparer,
        { ingested } as unknown as TransactionsLogService,
        { ingested: metricsIngested, newTransactions } as unknown as TransactionsMetricsService,
        { notify } as unknown as TransactionsChangedService
    );
    return { service, domain, imports, categorize, lock, ingested, metricsIngested, newTransactions, sha256Hex, notify };
}

function insertedRows(built: Built): NewTransaction[] {
    return (built.domain['insertMany']?.mock.calls ?? []).flatMap((call: unknown[]) => call[0] as NewTransaction[]);
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('TransactionIngestionService', () => {
    const account: FinancialAccount = makeFinancialAccount({ id: 'acc', currency: 'BRL' });

    it('recusa substituição que perderia linhas no destino', async () => {
        const built = build(account);
        const undo = { removed: 2, restored: 0, skipped: [] };
        await expect(built.service.ingest({ accountId: 'acc', source: 'ofx', items: [incoming('ofx:1')] }, undo)).rejects.toMatchObject({
            code: 'imports.replace_conflict',
            status: 409
        });
        expect(built.domain['insertMany']).not.toHaveBeenCalled();
    });

    it('só notifica a troca depois do commit, mesmo com tudo duplicado no destino', async () => {
        const built = build(account, {
            existing: [makeTransaction({ accountId: 'acc', source: 'ofx', externalId: 'ofx:1', description: 'Compra' })]
        });
        const callbacks: Array<() => Promise<void>> = [];
        TransactionalContext.set({
            withTransaction: <T>(fn: () => Promise<T>): Promise<T> => fn(),
            afterCommit: (fn: () => Promise<void>) => {
                callbacks.push(fn);
                return Promise.resolve();
            }
        } as unknown as DatabaseClient);
        const undo = { removed: 1, restored: 0, skipped: [] };
        const result = await built.service.ingest({ accountId: 'acc', source: 'ofx', items: [incoming('ofx:1')] }, undo);
        expect(result.inserted).toBe(0);
        expect(built.notify).not.toHaveBeenCalled();
        expect(callbacks).toHaveLength(1);
        await callbacks[0]?.();
        expect(built.notify).toHaveBeenCalledTimes(1);
    });

    it('insere e categoriza o lote uma vez, com a moeda da conta e o lock da conta', async () => {
        const built: Built = build(account);

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'pluggy',
            items: [incoming('pluggy:1'), incoming('pluggy:2', { currency: 'USD' })]
        });

        expect(result).toEqual(makeIngestionResult({ inserted: 2 }));
        expect(built.categorize).toHaveBeenCalledTimes(1);
        expect(built.lock).toHaveBeenCalledWith('acc');
        expect(insertedRows(built)).toMatchObject([
            { accountId: 'acc', currency: 'BRL', categoryId: 'cat-1', categorySource: 'dictionary', isSample: false },
            { currency: 'BRL' }
        ]);
        expect(built.ingested).toHaveBeenCalled();
        expect(built.metricsIngested).toHaveBeenCalledWith('pluggy', result);
        expect(built.notify).toHaveBeenCalledTimes(1);
    });

    it('conta as transações novas por canal e pela origem da categoria', async () => {
        const account: FinancialAccount = makeFinancialAccount({ id: 'acc', currency: 'BRL' });
        const pluggy: Built = build(account);
        await pluggy.service.ingest({ accountId: 'acc', source: 'pluggy', items: [incoming('pluggy:1'), incoming('pluggy:2')] });
        expect(pluggy.newTransactions).toHaveBeenCalledWith('bank_connection', new Map([['dictionary', 2]]));

        const bankConnection: Built = build(account);
        await bankConnection.service.ingest({
            accountId: 'acc',
            source: 'bank_connection',
            items: [incoming('malvo:1'), incoming('malvo:2')]
        });
        expect(bankConnection.newTransactions).toHaveBeenCalledWith('bank_connection', new Map([['dictionary', 2]]));

        const email: Built = build(account);
        await email.service.ingest({ accountId: 'acc', source: 'ofx', channel: 'email', importId: 'imp', items: [incoming('ofx:1')] });
        expect(email.newTransactions).toHaveBeenCalledWith('email', new Map([['dictionary', 1]]));

        const upload: Built = build(account);
        await upload.service.ingest({ accountId: 'acc', source: 'csv', importId: 'imp', items: [incoming('csv:1')] });
        expect(upload.newTransactions).toHaveBeenCalledWith('upload', new Map([['dictionary', 1]]));

        const sample: Built = build(account);
        await sample.service.ingest({ accountId: 'acc', source: 'sample', items: [incoming('sample:1')] });
        expect(sample.newTransactions).not.toHaveBeenCalled();
    });

    it('a prévia conta só as saídas que ficariam sem categoria, sem gravar nem medir', async () => {
        const account: FinancialAccount = makeFinancialAccount({ id: 'acc', currency: 'BRL' });
        const built: Built = build(account);
        built.categorize.mockResolvedValueOnce([
            { categoryId: null, source: 'none', ruleId: null },
            { categoryId: 'cat-1', source: 'rule', ruleId: 'r-1' }
        ]);

        const count: number = await built.service.countUncategorizedOutgoing([
            incoming('x:1'),
            incoming('x:2'),
            incoming('x:3', { amountMinor: 900 })
        ]);

        expect(count).toBe(1);
        expect(built.categorize.mock.calls[0]?.[0]).toHaveLength(2);
        expect(built.domain['insertMany']).not.toHaveBeenCalled();
    });

    it('lançamento à mão com categoria escolhida grava como escolha do usuário, sem passar pelo categorizador', async () => {
        const built: Built = build(account);

        await built.service.ingest({
            accountId: 'acc',
            source: 'manual',
            items: [incoming('manual:1', { categoryId: 'cat-chosen' }), incoming('manual:2')]
        });

        expect(insertedRows(built)).toMatchObject([
            { externalId: 'manual:1', source: 'manual', categoryId: 'cat-chosen', categorySource: 'user', ruleId: null },
            { externalId: 'manual:2', source: 'manual', categoryId: 'cat-1', categorySource: 'dictionary' }
        ]);
        expect(built.categorize).toHaveBeenCalledWith([expect.objectContaining({ amountMinor: -5000 })]);
        expect(built.domain['fileRows']).not.toHaveBeenCalled();
        expect(built.domain['providerRows']).not.toHaveBeenCalled();
    });

    it('reingestão sem mudança dá unchanged e não escreve nada', async () => {
        const row: Transaction = makeTransaction({ externalId: 'pluggy:1', description: 'Compra', amountMinor: '-5000' });
        const built: Built = build(account, { existing: [row] });

        const result = await built.service.ingest({ accountId: 'acc', source: 'pluggy', items: [incoming('pluggy:1')] });

        expect(result).toMatchObject({ unchanged: 1, inserted: 0 });
        expect(built.domain['patch']).not.toHaveBeenCalled();
        expect(built.categorize).toHaveBeenCalledWith([]);
        expect(built.notify).not.toHaveBeenCalled();
    });

    it('mudança de descrição recategoriza quando a origem não é o usuário', async () => {
        const row: Transaction = makeTransaction({
            id: 'row-1',
            externalId: 'pluggy:1',
            description: 'Antiga',
            categorySource: 'dictionary'
        });
        const built: Built = build(account, { existing: [row] });

        const result = await built.service.ingest({ accountId: 'acc', source: 'pluggy', items: [incoming('pluggy:1')] });

        expect(result).toMatchObject({ updated: 1 });
        expect(built.domain['patch']).toHaveBeenCalledWith(
            'row-1',
            expect.objectContaining({ description: 'Compra', categoryId: 'cat-1', categorySource: 'dictionary' })
        );
    });

    it('mudança de descrição preserva a categoria escolhida pelo usuário', async () => {
        const row: Transaction = makeTransaction({
            id: 'row-1',
            externalId: 'pluggy:1',
            description: 'Antiga',
            categorySource: 'user',
            categoryId: 'mine'
        });
        const built: Built = build(account, { existing: [row] });

        await built.service.ingest({ accountId: 'acc', source: 'pluggy', items: [incoming('pluggy:1')] });

        const patch: Record<string, unknown> = built.domain['patch']?.mock.calls[0]?.[1] as Record<string, unknown>;
        expect(patch).toMatchObject({ description: 'Compra' });
        expect(patch).not.toHaveProperty('categoryId');
        expect(patch).not.toHaveProperty('categorySource');
    });

    it('o documento vira HMAC e nunca aparece no valor gravado', async () => {
        const built: Built = build(account);

        await built.service.ingest({
            accountId: 'acc',
            source: 'pluggy',
            items: [incoming('pluggy:1', { counterpartyDocument: '000.000.001-91', counterpartyName: 'Maria Souza' })]
        });

        expect(built.sha256Hex).toHaveBeenCalledWith('doc:00000000191');
        expect(insertedRows(built)[0]).toMatchObject({ counterpartyKey: KEY, counterpartyName: 'Maria Souza' });
        expect(JSON.stringify(built.domain['insertMany']?.mock.calls)).not.toContain('00000000191');
    });

    it('valor zero e linhas inválidas dão rejected; ids repetidos viram duplicates', async () => {
        const built: Built = build(account);

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'pluggy',
            items: [
                incoming('pluggy:z', { amountMinor: 0 }),
                incoming('pluggy:d', { date: 'ontem' }),
                incoming('pluggy:k'),
                incoming('pluggy:k')
            ]
        });

        expect(result).toMatchObject({ rejected: 2, duplicates: 1, inserted: 1 });
    });

    it('arquivo chegando é absorvido pela linha da Pluggy e conta como duplicata', async () => {
        const target: Transaction = makeTransaction({ id: 'p1', source: 'pluggy', amountMinor: '-5000' });
        const built: Built = build(account, { providerRows: [target] });

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'ofx',
            importId: 'imp-1',
            items: [incoming('ofx:1', { date: '2026-09-11' }), incoming('ofx:2', { amountMinor: -777 })]
        });

        expect(result).toMatchObject({ duplicates: 1, inserted: 1 });
        expect(built.domain['markAbsorbed']).toHaveBeenCalledWith('p1', 'ofx:1', 'imp-1');
        expect(insertedRows(built)).toMatchObject([{ externalId: 'ofx:2', importId: 'imp-1' }]);
    });

    it('arquivo já absorvido antes é duplicata e não grava', async () => {
        const absorbing: Transaction = makeTransaction({ absorbedExternalId: 'ofx:1' });
        const built: Built = build(account, { absorbing: [absorbing] });

        const result = await built.service.ingest({ accountId: 'acc', source: 'ofx', items: [incoming('ofx:1')] });

        expect(result).toMatchObject({ duplicates: 1, inserted: 0 });
        expect(insertedRows(built)).toEqual([]);
    });

    it('linha de arquivo repetida e sem mudança também conta como duplicata', async () => {
        const row: Transaction = makeTransaction({ externalId: 'ofx:1', source: 'ofx', description: 'Compra', amountMinor: '-5000' });
        const built: Built = build(account, { existing: [row] });

        const result = await built.service.ingest({ accountId: 'acc', source: 'ofx', items: [incoming('ofx:1')] });

        expect(result).toMatchObject({ duplicates: 1, unchanged: 0 });
    });

    it('Pluggy chegando substitui o arquivo e herda a categoria escolhida pelo usuário', async () => {
        const file: Transaction = makeTransaction({
            id: 'f1',
            externalId: 'ofx:1',
            source: 'ofx',
            importId: 'imp-9',
            amountMinor: '-5000',
            categoryId: 'mine',
            categorySource: 'user',
            ruleId: null
        });
        const built: Built = build(account, { fileRows: [file] });

        const result = await built.service.ingest({ accountId: 'acc', source: 'pluggy', items: [incoming('pluggy:1')] });

        expect(result).toMatchObject({ superseded: 1, inserted: 0 });
        expect(insertedRows(built)[0]).toMatchObject({
            categoryId: 'mine',
            categorySource: 'user',
            absorbedExternalId: 'ofx:1',
            absorbedImportId: 'imp-9'
        });
        expect(built.domain['markSuperseded']).toHaveBeenCalledWith('f1', insertedRows(built)[0]?.id);
        expect(built.categorize).toHaveBeenCalledWith([]);
    });

    it('Pluggy chegando sobre arquivo sem escolha do usuário categoriza de novo', async () => {
        const file: Transaction = makeTransaction({
            id: 'f1',
            externalId: 'ofx:1',
            source: 'ofx',
            amountMinor: '-5000',
            categorySource: 'dictionary'
        });
        const built: Built = build(account, { fileRows: [file] });

        await built.service.ingest({ accountId: 'acc', source: 'pluggy', items: [incoming('pluggy:1')] });

        expect(insertedRows(built)[0]).toMatchObject({ categoryId: 'cat-1', categorySource: 'dictionary' });
    });

    it('bank_connection chegando substitui o arquivo e herda a categoria escolhida pelo usuário', async () => {
        const file: Transaction = makeTransaction({
            id: 'f2',
            externalId: 'ofx:2',
            source: 'ofx',
            importId: 'imp-10',
            amountMinor: '-5000',
            categoryId: 'mine',
            categorySource: 'user',
            ruleId: null
        });
        const built: Built = build(account, { fileRows: [file] });

        const result = await built.service.ingest({ accountId: 'acc', source: 'bank_connection', items: [incoming('malvo:1')] });

        expect(result).toMatchObject({ superseded: 1, inserted: 0 });
        expect(insertedRows(built)[0]).toMatchObject({
            source: 'bank_connection',
            categoryId: 'mine',
            categorySource: 'user',
            absorbedExternalId: 'ofx:2',
            absorbedImportId: 'imp-10'
        });
        expect(built.domain['markSuperseded']).toHaveBeenCalledWith('f2', insertedRows(built)[0]?.id);
    });

    it('conflito na inserção (outra gravação ganhou) vira unchanged e não substitui o arquivo', async () => {
        const file: Transaction = makeTransaction({ id: 'f1', source: 'ofx', amountMinor: '-5000' });
        const built: Built = build(account, { fileRows: [file], insertConflict: true });

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'pluggy',
            items: [incoming('pluggy:1'), incoming('pluggy:2', { amountMinor: -1 })]
        });

        expect(result).toMatchObject({ unchanged: 2, superseded: 0, inserted: 0 });
        expect(built.domain['markSuperseded']).not.toHaveBeenCalled();
    });

    it('lote de exemplo grava isSample por padrão e respeita o valor explícito', async () => {
        const sample: Built = build(account);
        const explicit: Built = build(account);

        await sample.service.ingest({ accountId: 'acc', source: 'sample', items: [incoming('sample:1')] });
        await explicit.service.ingest({ accountId: 'acc', source: 'sample', isSample: false, items: [incoming('sample:1')] });

        expect(insertedRows(sample)[0]?.isSample).toBe(true);
        expect(insertedRows(explicit)[0]?.isSample).toBe(false);
        expect(sample.domain['fileRows']).not.toHaveBeenCalled();
        expect(sample.domain['providerRows']).not.toHaveBeenCalled();
    });

    it('CSV depois de OFX no mesmo período reconhece duplicatas com 1 dia de diferença sem criar linha', async () => {
        const ofxRows: Transaction[] = [
            makeTransaction({
                id: 'ofx-1',
                source: 'ofx',
                importId: 'imp-ofx',
                externalId: 'ofx:1',
                date: new Date(2026, 8, 9),
                amountMinor: '-3490',
                description: 'Spotify',
                normalizedDescription: 'SPOTIFY'
            }),
            makeTransaction({
                id: 'ofx-2',
                source: 'ofx',
                importId: 'imp-ofx',
                externalId: 'ofx:2',
                date: new Date(2026, 8, 10),
                amountMinor: '-3250',
                description: 'Uber *Trip',
                normalizedDescription: 'UBER TRIP'
            })
        ];
        const built: Built = build(account, {
            fileRows: ofxRows,
            importPeriods: new Map([['imp-ofx', { fromDate: '2026-09-09', toDate: '2026-09-12' }]])
        });

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-csv',
            items: [
                incoming('csv:1', { date: '2026-09-09', amountMinor: -3490, description: 'Spotify Brasil' }),
                incoming('csv:2', { date: '2026-09-11', amountMinor: -3250, description: 'Uber' })
            ]
        });

        expect(result).toEqual(makeIngestionResult({ duplicates: 2 }));
        expect(built.imports['periodsByIds']).toHaveBeenCalledWith(['imp-ofx']);
        expect(insertedRows(built)).toEqual([]);
        expect(built.domain['markAbsorbed']).not.toHaveBeenCalled();
    });

    it('com 1 dia de diferença sem período conhecido no envio anterior entra como novo e volta em similar', async () => {
        const ofxRow: Transaction = makeTransaction({
            id: 'ofx-2',
            source: 'ofx',
            importId: null,
            externalId: 'ofx:2',
            date: new Date(2026, 8, 10),
            amountMinor: '-3250',
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP'
        });
        const built: Built = build(account, { fileRows: [ofxRow] });

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-csv',
            items: [
                incoming('csv:1', { date: '2026-09-09', amountMinor: -1000, description: 'Lanche' }),
                incoming('csv:2', { date: '2026-09-11', amountMinor: -3250, description: 'Uber' })
            ]
        });

        expect(result).toMatchObject({ inserted: 2, duplicates: 0 });
        expect(result.similar).toEqual([
            expect.objectContaining({ existingTransactionId: 'ofx-2', date: '2026-09-11', existingDate: '2026-09-10' })
        ]);
    });

    it('mesmo valor e data com descrição diferente não descarta: insere e devolve em similar', async () => {
        const existing: Transaction = makeTransaction({
            id: 'ofx-1',
            source: 'ofx',
            externalId: 'ofx:1',
            date: new Date(2026, 8, 10),
            amountMinor: '-5000',
            description: 'Uber *Trip',
            normalizedDescription: 'UBER TRIP'
        });
        const built: Built = build(account, { fileRows: [existing] });

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-csv',
            items: [incoming('csv:1', { date: '2026-09-10', amountMinor: -5000, description: 'Farmacia Sao Paulo' })]
        });

        expect(result).toMatchObject({ inserted: 1, duplicates: 0 });
        expect(insertedRows(built)).toHaveLength(1);
        expect(result.similar).toEqual([
            {
                transactionId: insertedRows(built)[0]?.id,
                existingTransactionId: 'ofx-1',
                date: '2026-09-10',
                amountMinor: -5000,
                description: 'Farmacia Sao Paulo',
                existingDate: '2026-09-10',
                existingDescription: 'Uber *Trip'
            }
        ]);
    });

    it('CSV chegando depois de linha de banco já absorvida por OFX reconhece duplicata sem sobrescrever o vínculo do OFX', async () => {
        const absorbedBank: Transaction = makeTransaction({
            id: 'bank-1',
            source: 'bank_connection',
            externalId: 'malvo:1',
            absorbedExternalId: 'ofx:1',
            absorbedImportId: 'imp-ofx',
            date: new Date(2026, 8, 10),
            amountMinor: '-1500',
            description: 'CAFE CENTRAL',
            normalizedDescription: 'CAFE CENTRAL'
        });
        const built: Built = build(account, { providerRows: [absorbedBank] });

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-csv',
            items: [incoming('csv:1', { date: '2026-09-10', amountMinor: -1500, description: 'Cafe Central' })]
        });

        expect(result).toEqual(makeIngestionResult({ duplicates: 1 }));
        expect(built.domain['markAbsorbed']).not.toHaveBeenCalled();
    });

    it('lote com mais de 500 linhas é planejado inteiro de uma vez sem reutilizar candidata nem confundir linhas do próprio lote', async () => {
        const existingCafe: Transaction = makeTransaction({
            id: 'old-cafe',
            source: 'ofx',
            externalId: 'ofx:cafe',
            date: new Date(2026, 8, 20),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const built: Built = build(account, { fileRows: [existingCafe] });
        const items: IncomingTransaction[] = [
            ...Array.from({ length: 498 }, (_, index: number) =>
                incoming(`csv:${String(index).padStart(5, '0')}`, {
                    date: '2026-09-01',
                    amountMinor: -(index + 100),
                    description: `ITEM ${String(index)}`
                })
            ),
            incoming('csv:00498', { date: '2026-09-20', amountMinor: -1500, description: 'CAFE' }),
            incoming('csv:00499', { date: '2026-09-20', amountMinor: -2000, description: 'LANCHE' }),
            incoming('csv:00500', { date: '2026-09-20', amountMinor: -1500, description: 'CAFE' }),
            incoming('csv:00501', { date: '2026-09-20', amountMinor: -2000, description: 'LANCHE' })
        ];

        const result = await built.service.ingest({ accountId: 'acc', source: 'csv', importId: 'imp-big', items });

        expect(result).toMatchObject({ inserted: 501, duplicates: 1, similar: [] });
        expect(built.domain['fileRows']).toHaveBeenCalledTimes(1);
    });

    it('em lote com mais de 500 linhas, o período usado para tolerância de 1 dia é o do arquivo inteiro', async () => {
        const existingBoundary: Transaction = makeTransaction({
            id: 'ofx-d20',
            source: 'ofx',
            importId: 'imp-prev',
            externalId: 'ofx:d20',
            date: new Date(2026, 8, 20),
            amountMinor: '-3250',
            description: 'UBER *TRIP',
            normalizedDescription: 'UBER TRIP'
        });
        const built: Built = build(account, {
            fileRows: [existingBoundary],
            importPeriods: new Map([['imp-prev', { fromDate: '2026-09-01', toDate: '2026-09-30' }]])
        });
        const items: IncomingTransaction[] = [
            ...Array.from({ length: 500 }, (_, index: number) =>
                incoming(`csv:${String(index).padStart(5, '0')}`, {
                    date: '2026-09-01',
                    amountMinor: -(index + 100),
                    description: `ITEM ${String(index)}`
                })
            ),
            incoming('csv:00500', { date: '2026-09-21', amountMinor: -3250, description: 'UBER' })
        ];

        const result = await built.service.ingest({ accountId: 'acc', source: 'csv', importId: 'imp-wide', items });

        expect(result).toMatchObject({ inserted: 500, duplicates: 1, similar: [] });
    });

    it('planeja o arquivo inteiro antes de gravar: linha 500 (táxi 31/12) não absorve o café de banco de 01/01 que casa na linha 501', async () => {
        const bankCafeJan1: Transaction = makeTransaction({
            id: 'bank-jan1',
            source: 'bank_connection',
            externalId: 'malvo:jan1',
            absorbedExternalId: null,
            date: new Date(2027, 0, 1),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const built: Built = build(account, { providerRows: [bankCafeJan1] });
        const items: IncomingTransaction[] = [
            ...Array.from({ length: 499 }, (_, index: number) =>
                incoming(`ofx:a${String(index).padStart(4, '0')}`, {
                    date: '2026-12-15',
                    amountMinor: -(10000 + index),
                    description: `ITEM ${String(index)}`
                })
            ),
            incoming('ofx:d31-taxi', { date: '2026-12-31', amountMinor: -1500, description: 'TAXI' }),
            incoming('ofx:jan1-cafe', { date: '2027-01-01', amountMinor: -1500, description: 'CAFE' })
        ];

        const result = await built.service.ingest({ accountId: 'acc', source: 'ofx', importId: 'imp-501', items });

        expect(result).toEqual(makeIngestionResult({ inserted: 500, duplicates: 1 }));
        expect(built.domain['markAbsorbed']).toHaveBeenCalledWith('bank-jan1', 'ofx:jan1-cafe', 'imp-501');
        expect(insertedRows(built).map((row) => row.externalId)).toContain('ofx:d31-taxi');
        expect(insertedRows(built).map((row) => row.externalId)).not.toContain('ofx:jan1-cafe');
    });

    it('reserva identificadores exatos e absorvidos de todos os blocos antes de processar o primeiro bloco de 500', async () => {
        const jan1Row: Transaction = makeTransaction({
            id: 'row-jan1',
            source: 'ofx',
            importId: 'imp-prev',
            externalId: 'ofx:j1',
            date: new Date(2027, 0, 1),
            amountMinor: '-1500',
            description: 'PADARIA CENTRAL',
            normalizedDescription: 'PADARIA CENTRAL'
        });
        const absorbedRow: Transaction = makeTransaction({
            id: 'row-abs',
            source: 'bank_connection',
            externalId: 'malvo:a1',
            absorbedExternalId: 'ofx:j2',
            absorbedImportId: 'imp-prev',
            date: new Date(2027, 0, 1),
            amountMinor: '-2500',
            description: 'MERCADO',
            normalizedDescription: 'MERCADO'
        });
        const built: Built = build(account, {
            importPeriods: new Map([['imp-prev', { fromDate: '2026-12-20', toDate: '2027-01-10' }]])
        });
        built.domain['findByExternalIds']?.mockImplementation((_acc: string, ids: string[]) =>
            Promise.resolve(ids.includes('ofx:j1') ? [jan1Row] : [])
        );
        built.domain['findAbsorbing']?.mockImplementation((_acc: string, ids: string[]) =>
            Promise.resolve(ids.includes('ofx:j2') ? [absorbedRow] : [])
        );
        built.domain['fileRows']?.mockResolvedValue([jan1Row]);
        built.domain['providerRows']?.mockResolvedValue([absorbedRow]);
        const items: IncomingTransaction[] = [
            ...Array.from({ length: 498 }, (_, index: number) =>
                incoming(`ofx:a${String(index).padStart(4, '0')}`, {
                    date: '2026-12-15',
                    amountMinor: -(10000 + index),
                    description: `ITEM ${String(index)}`
                })
            ),
            incoming('ofx:d31-cafe', { date: '2026-12-31', amountMinor: -1500, description: 'PADARIA CENTRAL' }),
            incoming('ofx:d31-merc', { date: '2026-12-31', amountMinor: -2500, description: 'MERCADO' }),
            incoming('ofx:j1', { date: '2027-01-01', amountMinor: -1500, description: 'PADARIA CENTRAL' }),
            incoming('ofx:j2', { date: '2027-01-01', amountMinor: -2500, description: 'MERCADO' })
        ];

        const result = await built.service.ingest({ accountId: 'acc', source: 'ofx', importId: 'imp-new', items });

        expect(result).toEqual(makeIngestionResult({ inserted: 500, duplicates: 2 }));
        expect(insertedRows(built).map((row) => row.externalId)).toEqual(expect.arrayContaining(['ofx:d31-cafe', 'ofx:d31-merc']));
    });

    it('par do próprio dia com banco ainda não ligado vence o dia vizinho e preserva o táxi do dia seguinte', async () => {
        const day10Absorbed: Transaction = makeTransaction({
            id: 'bank-10',
            source: 'bank_connection',
            externalId: 'malvo:10',
            absorbedExternalId: 'ofx:10',
            absorbedImportId: 'imp-ofx',
            date: new Date(2026, 8, 10),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const day11Open: Transaction = makeTransaction({
            id: 'bank-11',
            source: 'bank_connection',
            externalId: 'malvo:11',
            absorbedExternalId: null,
            date: new Date(2026, 8, 11),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const built: Built = build(account, {
            providerRows: [day10Absorbed, day11Open],
            importPeriods: new Map([['imp-ofx', { fromDate: '2026-09-01', toDate: '2026-09-30' }]])
        });

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-csv',
            items: [
                incoming('csv:11', { date: '2026-09-11', amountMinor: -1500, description: 'Cafe' }),
                incoming('csv:12', { date: '2026-09-12', amountMinor: -1500, description: 'Taxi' })
            ]
        });

        expect(result).toEqual(makeIngestionResult({ inserted: 1, duplicates: 1 }));
        expect(built.domain['markAbsorbed']).toHaveBeenCalledWith('bank-11', 'csv:11', 'imp-csv');
        expect(insertedRows(built)).toMatchObject([{ externalId: 'csv:12', description: 'Taxi' }]);
    });

    it('divide lotes grandes em blocos de 500 na consulta por id e na gravação sob um único lock da conta', async () => {
        const built: Built = build(account);
        const items: IncomingTransaction[] = Array.from({ length: 1201 }, (_, index: number) =>
            incoming(`pluggy:${String(index).padStart(5, '0')}`)
        );

        const result = await built.service.ingest({ accountId: 'acc', source: 'pluggy', items });

        expect(result.inserted).toBe(1201);
        expect(built.lock).toHaveBeenCalledTimes(1);
        expect(built.domain['findByExternalIds']?.mock.calls.map((call: unknown[]) => (call[1] as unknown[]).length)).toEqual([
            500, 500, 201
        ]);
        expect(built.domain['insertMany']?.mock.calls.map((call: unknown[]) => (call[0] as unknown[]).length)).toEqual([500, 500, 201]);
    });

    it('lote vazio não toca o banco', async () => {
        const built: Built = build(account);

        const result = await built.service.ingest({ accountId: 'acc', source: 'pluggy', items: [] });

        expect(result.inserted).toBe(0);
        expect(built.lock).not.toHaveBeenCalled();
    });

    it('registra snapshot antes e depois ao atualizar ou casar linhas de arquivo com importId', async () => {
        const updatedRow: Transaction = makeTransaction({
            id: 'tx-upd',
            source: 'ofx',
            importId: 'imp-a',
            externalId: 'ofx:1',
            date: new Date(2026, 8, 10),
            amountMinor: '-5000',
            description: 'COMPRA ANTIGA',
            normalizedDescription: 'COMPRA ANTIGA',
            categoryId: null,
            categorySource: 'none'
        });
        const matchedRow: Transaction = makeTransaction({
            id: 'tx-match',
            source: 'ofx',
            importId: 'imp-a',
            externalId: 'ofx:2',
            date: new Date(2026, 8, 11),
            amountMinor: '-3250',
            description: 'UBER *TRIP',
            normalizedDescription: 'UBER TRIP',
            categoryId: 'cat-user',
            categorySource: 'user'
        });
        const bankRow: Transaction = makeTransaction({
            id: 'tx-bank',
            source: 'bank_connection',
            importId: null,
            externalId: 'malvo:1',
            absorbedExternalId: 'ofx:3',
            absorbedImportId: 'imp-a',
            date: new Date(2026, 8, 12),
            amountMinor: '-1500',
            description: 'CAFE',
            normalizedDescription: 'CAFE'
        });
        const built: Built = build(account, {
            existing: [updatedRow],
            fileRows: [updatedRow, matchedRow],
            providerRows: [bankRow],
            importPeriods: new Map([['imp-a', { fromDate: '2026-09-01', toDate: '2026-09-30' }]])
        });

        await built.service.ingest({
            accountId: 'acc',
            source: 'ofx',
            importId: 'imp-b',
            items: [
                incoming('ofx:1', { date: '2026-09-10', amountMinor: -6500, description: 'COMPRA NOVA' }),
                incoming('ofx:cross', { date: '2026-09-11', amountMinor: -3250, description: 'Uber' }),
                incoming('ofx:3', { date: '2026-09-12', amountMinor: -1500, description: 'CAFE' })
            ]
        });

        expect(built.imports['recordChanges']).toHaveBeenCalledWith([
            expect.objectContaining({
                importId: 'imp-b',
                transactionId: 'tx-upd',
                kind: 'updated',
                categoryUpdated: true,
                beforeState: expect.objectContaining({ amountMinor: -5000, description: 'COMPRA ANTIGA', categoryId: null }),
                afterState: expect.objectContaining({ amountMinor: -6500, description: 'COMPRA NOVA', categoryId: 'cat-1' })
            }),
            expect.objectContaining({
                importId: 'imp-b',
                transactionId: 'tx-match',
                kind: 'matched',
                categoryUpdated: false,
                beforeState: expect.objectContaining({ externalId: 'ofx:2', description: 'UBER *TRIP' }),
                afterState: expect.objectContaining({ externalId: 'ofx:cross', description: 'Uber' })
            })
        ]);
    });

    it('recusa gravar dentro da trava quando o lote já foi desfeito ou não existe', async () => {
        const built: Built = build(account);
        const order: string[] = [];
        built.lock.mockImplementation(() => {
            order.push('lock');
            return Promise.resolve(account);
        });
        built.imports['requireOpen']?.mockImplementation((id: string) => {
            order.push('requireOpen');
            return Promise.reject(new ImportNotFoundError(id));
        });

        await expect(
            built.service.ingest({ accountId: 'acc', source: 'ofx', importId: 'imp-undone', items: [incoming('ofx:1')] })
        ).rejects.toMatchObject({ code: 'imports.import_not_found' });

        expect(order).toEqual(['lock', 'requireOpen']);
        expect(built.domain['insertMany']).not.toHaveBeenCalled();
        expect(built.imports['recordChanges']).not.toHaveBeenCalled();
        expect(built.notify).not.toHaveBeenCalled();
    });

    it('reconhece identificadores de vínculos ativos da mesma conta na gravação sem duplicar nem misturar contas', async () => {
        const linkedRow: Transaction = makeTransaction({
            id: 'tx-b',
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-b',
            externalId: 'csv:b',
            date: new Date(2026, 8, 10),
            amountMinor: '-3250',
            description: 'UBER TRIP',
            normalizedDescription: 'UBER TRIP'
        });
        const otherAccountRow: Transaction = makeTransaction({
            id: 'tx-other',
            accountId: 'acc-other',
            source: 'csv',
            importId: 'imp-x',
            externalId: 'csv:other'
        });
        const built: Built = build(account);
        built.imports['findChangeLinksByExternalIds']?.mockResolvedValue([
            makeTransactionImportChange({
                transactionId: 'tx-b',
                kind: 'matched',
                afterState: makeTransactionSnapshot({
                    source: 'csv',
                    externalId: 'csv:c',
                    date: '2026-09-10',
                    amountMinor: -3250,
                    description: 'UBER DO BRASIL',
                    normalizedDescription: 'UBER DO BRASIL'
                })
            }),
            makeTransactionImportChange({
                transactionId: 'tx-other',
                kind: 'matched',
                afterState: makeTransactionSnapshot({
                    source: 'csv',
                    externalId: 'csv:foreign',
                    date: '2026-09-10',
                    amountMinor: -1200,
                    description: 'OUTRA CONTA',
                    normalizedDescription: 'OUTRA CONTA'
                })
            })
        ]);
        built.domain['listByIds']?.mockResolvedValue([linkedRow, otherAccountRow]);

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-c2',
            items: [
                incoming('csv:c', { date: '2026-09-10', amountMinor: -3250, description: 'UBER DO BRASIL' }),
                incoming('csv:foreign', { date: '2026-09-10', amountMinor: -1200, description: 'OUTRA CONTA' })
            ]
        });

        expect(result).toEqual(makeIngestionResult({ inserted: 1, duplicates: 1 }));
        expect(insertedRows(built).map((row) => row.externalId)).toEqual(['csv:foreign']);
        expect(built.imports['recordChanges']).toHaveBeenCalledWith([
            expect.objectContaining({
                importId: 'imp-c2',
                transactionId: 'tx-b',
                kind: 'matched',
                afterState: expect.objectContaining({ externalId: 'csv:c', description: 'UBER DO BRASIL' })
            })
        ]);
    });

    it('atualiza lançamento ligado por vínculo quando o conteúdo mudou, guardando a identidade do lote no afterState', async () => {
        const csvRow: Transaction = makeTransaction({
            id: 'tx-csv',
            accountId: 'acc',
            source: 'csv',
            importId: 'imp-csv',
            externalId: 'csv:h1',
            date: new Date(2026, 8, 11),
            amountMinor: '-5000',
            description: 'RESTAURANTE',
            normalizedDescription: 'RESTAURANTE',
            categoryId: 'cat-user',
            categorySource: 'user'
        });
        const built: Built = build(account);
        built.imports['findChangeLinksByExternalIds']?.mockResolvedValue([
            makeTransactionImportChange({
                transactionId: 'tx-csv',
                kind: 'matched',
                afterState: makeTransactionSnapshot({
                    source: 'ofx',
                    externalId: 'ofx:F0',
                    date: '2026-09-11',
                    amountMinor: -5000,
                    description: 'RESTAURANTE',
                    normalizedDescription: 'RESTAURANTE'
                })
            })
        ]);
        built.domain['listByIds']?.mockResolvedValue([csvRow]);

        const result = await built.service.ingest({
            accountId: 'acc',
            source: 'ofx',
            importId: 'imp-ofx-2',
            items: [incoming('ofx:F0', { date: '2026-09-11', amountMinor: -5500, description: 'RESTAURANTE NOVO' })]
        });

        expect(result).toEqual(makeIngestionResult({ updated: 1, visibleImportUpdates: 1 }));
        expect(built.domain['patch']).toHaveBeenCalledWith(
            'tx-csv',
            expect.objectContaining({ amountMinor: -5500, description: 'RESTAURANTE NOVO' })
        );
        expect(built.domain['patch']?.mock.calls[0]?.[1]).not.toHaveProperty('categoryId');
        expect(built.imports['recordChanges']).toHaveBeenCalledWith([
            expect.objectContaining({
                importId: 'imp-ofx-2',
                transactionId: 'tx-csv',
                kind: 'updated',
                beforeState: expect.objectContaining({ source: 'csv', externalId: 'csv:h1', amountMinor: -5000 }),
                afterState: expect.objectContaining({
                    source: 'ofx',
                    externalId: 'ofx:F0',
                    amountMinor: -5500,
                    description: 'RESTAURANTE NOVO'
                })
            })
        ]);
    });
});

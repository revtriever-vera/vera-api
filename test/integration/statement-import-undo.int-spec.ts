import { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAX_ACCOUNTS_PER_COMPANY } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { TransactionImportService } from '../../src/modules/transactions/services/transaction-import.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { Account, AllocationHarness } from './support/allocation-harness';

interface Reply {
    readonly status: number;
    readonly body: Record<string, unknown>;
}

interface UndoReply {
    readonly removed: number;
    readonly restored: number;
    readonly skipped: string[];
}

interface OfxEntry {
    readonly date: string;
    readonly amount: string;
    readonly id: string;
    readonly memo: string;
}

interface CardCsvEntry {
    readonly date: string;
    readonly title: string;
    readonly amount: string;
}

interface StoredTransaction {
    readonly id: string;
    readonly externalId: string;
    readonly source: string;
    readonly importId: string | null;
    readonly absorbedImportId: string | null;
    readonly date: string;
    readonly amountMinor: number;
    readonly description: string;
    readonly categorySource: string;
    readonly systemKey: string | null;
}

interface StoredChange {
    readonly importId: string;
    readonly transactionId: string;
    readonly kind: string;
    readonly afterExternalId: string;
}

interface PurchaseSeed {
    readonly day: number;
    readonly memo: string;
    readonly cents: number;
    readonly id: string;
}

interface SampleFile {
    readonly kind: 'ofx' | 'csv';
    readonly rows: readonly PurchaseSeed[];
}

function seededRandom(seed: number): () => number {
    let state: number = seed >>> 0;
    return (): number => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value: number = Math.imul(state ^ (state >>> 15), state | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
    };
}

function sampleMemo(
    kind: 'ofx' | 'csv',
    purchase: PurchaseSeed,
    next: () => number,
    pick: <T>(items: readonly T[]) => T,
    memos: readonly string[]
): string {
    if (kind === 'ofx' && next() < 0.25) {
        return pick(memos);
    }
    if (kind === 'csv' && next() < 0.3) {
        return `${purchase.memo} SP`;
    }
    return purchase.memo;
}

function sampleWorld(next: () => number): { readonly bought: readonly PurchaseSeed[]; readonly nextFile: () => SampleFile } {
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
    const memos: readonly string[] = ['PADARIA', 'UBER', 'NETFLIX', 'MERCADO LUA', 'IFOOD'];
    const bought: PurchaseSeed[] = Array.from({ length: 3 + Math.floor(next() * 3) }, (_, index: number) => ({
        day: 10 + Math.floor(next() * 3),
        memo: pick(memos),
        cents: pick([1000, 1500]),
        id: `F${String(index)}`
    }));
    const nextFile = (): SampleFile => {
        const kind: 'ofx' | 'csv' = next() < 0.55 ? 'ofx' : 'csv';
        const rows: PurchaseSeed[] = bought
            .filter(() => next() < 0.8)
            .map((purchase: PurchaseSeed): PurchaseSeed => ({
                id: purchase.id,
                day: kind === 'csv' && next() < 0.3 ? purchase.day + 1 : purchase.day,
                memo: sampleMemo(kind, purchase, next, pick, memos),
                cents: kind === 'ofx' && next() < 0.35 ? pick([1000, 1500, 2000]) : purchase.cents
            }));
        return { kind, rows: rows.length === 0 ? [bought[0]!] : rows };
    };
    return { bought, nextFile };
}

function sampleBuffer(file: SampleFile): Buffer {
    const pad = (value: number): string => String(value).padStart(2, '0');
    const money = (cents: number): string => (cents / 100).toFixed(2);
    if (file.kind === 'ofx') {
        return cardOfx(
            file.rows.map((row: PurchaseSeed): OfxEntry => ({
                date: `202609${pad(row.day)}`,
                amount: `-${money(row.cents)}`,
                id: row.id,
                memo: row.memo
            }))
        );
    }
    return cardCsv(
        file.rows.map((row: PurchaseSeed): CardCsvEntry => ({
            date: `2026-09-${pad(row.day)}`,
            title: row.memo,
            amount: money(row.cents)
        }))
    );
}

function cardOfx(entries: readonly OfxEntry[], last4: string = '4321'): Buffer {
    const transactions: string = entries
        .map(
            (entry: OfxEntry): string =>
                `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${entry.date}<TRNAMT>${entry.amount}<FITID>${entry.id}<MEMO>${entry.memo}</STMTTRN>`
        )
        .join('\n');
    return Buffer.from(
        `<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>NU PAGAMENTOS S.A.<FID>260</FI></SONRS></SIGNONMSGSRSV1>` +
            `<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>BRL<CCACCTFROM><ACCTID>CARD-${last4}</CCACCTFROM>` +
            `<BANKTRANLIST>${transactions}</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`,
        'utf-8'
    );
}

function cardCsv(entries: readonly CardCsvEntry[]): Buffer {
    const lines: string[] = entries.map((entry: CardCsvEntry): string => `${entry.date},${entry.title},${entry.amount}`);
    return Buffer.from(['date,title,amount', ...lines].join('\n'), 'utf-8');
}

describe('statement import undo', () => {
    let harness: AllocationHarness;
    let origin: string;

    beforeAll(async () => {
        harness = await AllocationHarness.start('statement_import_undo');
        const address: AddressInfo = (harness.app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function upload(token: string, file: Buffer, fields: Record<string, string> = {}, name: string = 'extrato.ofx'): Promise<Reply> {
        const form: FormData = new FormData();
        for (const [key, value] of Object.entries(fields)) {
            form.append(key, value);
        }
        form.append('file', new Blob([new Uint8Array(file)]), name);
        const response: Response = await fetch(`${origin}/spending/imports`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${token}` }
        });
        return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    }

    async function undo(token: string, importId: string): Promise<{ status: number; body: UndoReply }> {
        return harness.call<UndoReply>(token, 'DELETE', `/spending/imports/${importId}`);
    }

    async function categoryIdByKey(owner: Account, systemKey: string): Promise<string> {
        const response = await harness.call<{ categories: { id: string; systemKey: string | null }[] }>(
            owner.token,
            'GET',
            '/spending/categories'
        );
        const found = response.body.categories.find((category) => category.systemKey === systemKey);
        return found?.id ?? '';
    }

    async function activeTransactions(owner: Account): Promise<StoredTransaction[]> {
        const result = await harness.pg.query<{
            id: string;
            externalId: string;
            source: string;
            importId: string | null;
            absorbedImportId: string | null;
            date: string;
            amountMinor: string;
            description: string;
            categorySource: string;
            systemKey: string | null;
        }>(
            `SELECT t."id", t."externalId", t."source", t."importId", t."absorbedImportId",
                    to_char(t."date", 'YYYY-MM-DD') AS "date", t."amountMinor", t."description",
                    t."categorySource", c."systemKey"
               FROM "Transactions" t
               LEFT JOIN "SpendingCategories" c ON c."id" = t."categoryId"
              WHERE t."companyId" = $1 AND t."deletedAt" IS NULL
              ORDER BY t."date" ASC, t."externalId" ASC`,
            [owner.company.id]
        );
        return result.rows.map((row) => ({ ...row, amountMinor: Number(row.amountMinor) }));
    }

    async function activeAccountCount(owner: Account): Promise<number> {
        const result = await harness.pg.query<{ total: string }>(
            'SELECT count(*) AS total FROM "FinancialAccounts" WHERE "companyId" = $1 AND "deletedAt" IS NULL',
            [owner.company.id]
        );
        return Number(result.rows[0]?.total ?? 0);
    }

    async function activeChanges(owner: Account): Promise<StoredChange[]> {
        const result = await harness.pg.query<StoredChange>(
            `SELECT "importId", "transactionId", "kind", "afterState"->>'externalId' AS "afterExternalId"
               FROM "TransactionImportChanges"
              WHERE "companyId" = $1 AND "deletedAt" IS NULL
              ORDER BY "createdAt" ASC, "id" ASC`,
            [owner.company.id]
        );
        return result.rows;
    }

    async function assertCompletedImportCounts(owner: Account): Promise<void> {
        const storedRows: StoredTransaction[] = await activeTransactions(owner);
        const owned: Map<string, number> = new Map<string, number>();
        for (const row of storedRows) {
            if (row.importId !== null) {
                owned.set(row.importId, (owned.get(row.importId) ?? 0) + 1);
            }
        }
        const completed = await harness.pg.query<{ id: string; inserted: number }>(
            'SELECT "id", "inserted" FROM "TransactionImports" WHERE "companyId" = $1 AND "deletedAt" IS NULL AND "status" = \'completed\'',
            [owner.company.id]
        );
        for (const imp of completed.rows) {
            expect(imp.inserted).toBe(owned.get(imp.id) ?? 0);
        }
    }

    function assertLinkedOfxAmounts(
        file: SampleFile,
        importId: string,
        knownBefore: ReadonlySet<string>,
        nowRows: readonly StoredTransaction[],
        nowChanges: readonly StoredChange[]
    ): void {
        if (file.kind !== 'ofx') {
            return;
        }
        const mine: StoredChange[] = nowChanges.filter((entry) => entry.importId === importId && entry.kind !== 'identity');
        for (const purchase of file.rows) {
            const externalId: string = `ofx:${purchase.id}`;
            if (!knownBefore.has(externalId)) {
                continue;
            }
            const change: StoredChange | undefined = mine.find((entry) => entry.afterExternalId === externalId);
            const row: StoredTransaction | undefined =
                change !== undefined
                    ? nowRows.find((candidate) => candidate.id === change.transactionId)
                    : nowRows.find((candidate) => candidate.externalId === externalId && candidate.importId === importId);
            expect(row).toBeDefined();
            expect(row?.amountMinor).toBe(-purchase.cents);
        }
    }

    async function runSeedSequence(seed: number): Promise<void> {
        const next: () => number = seededRandom(seed * 15_485_863);
        const { bought, nextFile } = sampleWorld(next);
        const owner: Account = await harness.signUp(`seq_sorteada_${String(seed)}`);
        const active: string[] = [];
        for (let step = 0; step < 5; step += 1) {
            if (next() < 0.25 && active.length > 1) {
                const [id] = active.splice(Math.floor(next() * active.length), 1);
                expect((await undo(owner.token, id!)).status).toBe(200);
                await assertCompletedImportCounts(owner);
                continue;
            }
            const file: SampleFile = step === 4 ? { kind: 'ofx', rows: bought } : nextFile();
            const beforeRows: StoredTransaction[] = await activeTransactions(owner);
            const beforeChanges: StoredChange[] = await activeChanges(owner);
            const knownBefore: Set<string> = new Set<string>([
                ...beforeRows.map((row) => row.externalId),
                ...beforeChanges.map((entry) => entry.afterExternalId)
            ]);
            const reply: Reply = await upload(owner.token, sampleBuffer(file), {}, file.kind === 'ofx' ? 'a.ofx' : 'a.csv');
            expect(reply.status).toBe(201);
            const importId: string = String(reply.body['id']);
            active.push(importId);
            const nowRows: StoredTransaction[] = await activeTransactions(owner);
            const nowChanges: StoredChange[] = await activeChanges(owner);
            const targets: Set<string> = new Set<string>([
                ...nowRows.filter((row) => row.importId === importId).map((row) => row.id),
                ...nowChanges
                    .filter((entry) => entry.importId === importId && entry.kind !== 'identity')
                    .map((entry) => entry.transactionId)
            ]);
            expect(targets.size).toBe(file.rows.length);
            assertLinkedOfxAmounts(file, importId, knownBefore, nowRows, nowChanges);
            await assertCompletedImportCounts(owner);
        }
        for (const id of active) {
            expect((await undo(owner.token, id)).status).toBe(200);
        }
        expect(await activeTransactions(owner)).toEqual([]);
        expect(await activeChanges(owner)).toEqual([]);
        expect(await activeAccountCount(owner)).toBe(0);
    }

    describe('troca de conta no envio', () => {
        const file = cardOfx([
            { date: '20261230', amount: '-50.00', id: 'A', memo: 'UBER' },
            { date: '20261231', amount: '-10.00', id: 'B', memo: 'CAFE' },
            { date: '20270101', amount: '-15.00', id: 'C', memo: 'LOJA' }
        ]);
        const counts = { '2026-12': 2, '2027-01': 1 };
        const conflict = { status: 409, body: { type: 'imports.replace_conflict' } };
        const newAccount = { newAccountName: 'Destino', newAccountKind: 'credit_card' };

        async function history(owner: Account): Promise<unknown[]> {
            const result = await harness.call<{ data: unknown[] }>(owner.token, 'GET', '/spending/imports');
            expect(result.status).toBe(200);
            return result.body.data;
        }

        it('troca para conta nova, remove a antiga vazia e recusa repetir o pedido após perder a resposta', async () => {
            const owner = await harness.signUp('replace-new');
            const first = await upload(owner.token, file);
            expect(first).toMatchObject({ status: 201, body: { inserted: 3, monthCounts: counts } });
            const fields = { ...newAccount, replacesImportId: String(first.body['id']) };
            const moved = await upload(owner.token, file, fields, 'renomeado.ofx');
            expect(moved).toMatchObject({ status: 201, body: { accountName: 'Destino', inserted: 3, monthCounts: counts } });
            expect(moved.body['accountId']).not.toBe(first.body['accountId']);
            expect(await upload(owner.token, file, fields)).toMatchObject(conflict);
            expect(await activeAccountCount(owner)).toBe(1);
            expect((await activeTransactions(owner)).map((row) => row.importId)).toEqual(Array(3).fill(moved.body['id']));
            expect(await history(owner)).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ id: first.body['id'], status: 'undone' }),
                    expect.objectContaining({ id: moved.body['id'], status: 'completed' })
                ])
            );
        });

        it('aceita uma única troca entre duas simultâneas para contas existentes', async () => {
            const owner = await harness.signUp('replace-race');
            const accounts = harness.app.get(FinancialAccountService, { strict: false });
            const create = (name: string) =>
                harness.inCompany(owner.company.id, () => accounts.createFileAccount({ kind: 'credit_card', currency: 'BRL', name }));
            const first = await upload(owner.token, file);
            const replacesImportId = String(first.body['id']);
            const targets = [await create('Destino A'), await create('Destino B')];
            const results = await Promise.all(targets.map(({ id }) => upload(owner.token, file, { accountId: id, replacesImportId })));
            expect(results.map((result) => result.status).sort((a, b) => a - b)).toEqual([201, 409]);
            expect(results.find((result) => result.status === 409)).toMatchObject(conflict);
            const winner = results.findIndex((result) => result.status === 201);
            expect(results[winner]?.body['accountId']).toBe(targets[winner]?.id);
            expect((await activeTransactions(owner)).map((row) => row.importId)).toEqual(Array(3).fill(results[winner]?.body['id']));
            expect(await activeAccountCount(owner)).toBe(2);
            expect(await history(owner)).toHaveLength(2);
        });

        it('preserva os dois envios iguais e conta todos os meses mesmo quando o segundo só tem duplicadas', async () => {
            const owner = await harness.signUp('replace-shared');
            const first = await upload(owner.token, file);
            const second = await upload(owner.token, file, { accountId: String(first.body['accountId']) });
            expect(second).toMatchObject({ status: 201, body: { inserted: 0, duplicates: 3, monthCounts: counts } });
            const before = await activeTransactions(owner);
            const changes = await activeChanges(owner);
            const imports = await history(owner);
            for (const sent of [first, second]) {
                expect(await upload(owner.token, file, { ...newAccount, replacesImportId: String(sent.body['id']) })).toMatchObject(
                    conflict
                );
            }
            expect(await activeTransactions(owner)).toEqual(before);
            expect(await activeChanges(owner)).toEqual(changes);
            expect(await history(owner)).toEqual(imports);
            expect(await activeAccountCount(owner)).toBe(1);
        });

        it('mantém a categoria editada depois do envio e recusa a troca inteira', async () => {
            const owner = await harness.signUp('replace-edit');
            const first = await upload(owner.token, file);
            const [row] = await activeTransactions(owner);
            const categoryId = await categoryIdByKey(owner, 'leisure');
            const response = await harness.call(owner.token, 'PATCH', '/spending/transactions/' + row!.id, { categoryId });
            expect(response.status).toBe(200);
            const before = await activeTransactions(owner);
            expect(before[0]?.categorySource).toBe('user');
            expect(await upload(owner.token, file, { ...newAccount, replacesImportId: String(first.body['id']) })).toMatchObject(conflict);
            expect(await activeTransactions(owner)).toEqual(before);
            expect(await activeAccountCount(owner)).toBe(1);
        });

        it('reverte inclusive a remoção da conta original se falhar depois de gravar os lançamentos no destino', async () => {
            const owner = await harness.signUp('replace-rollback');
            const csv = cardCsv([{ date: '2026-12-01', title: 'CAFE', amount: '3.00' }]);
            const first = await upload(owner.token, csv, {}, 'cartao.csv');
            const fields = { ...newAccount, replacesImportId: String(first.body['id']) };
            const before = await activeTransactions(owner);
            const imports = await history(owner);
            const service = harness.app.get(TransactionImportService, { strict: false });
            const finish = vi.spyOn(service, 'finish').mockRejectedValueOnce(new Error('finish failed'));
            try {
                expect((await upload(owner.token, csv, fields, 'cartao.csv')).status).toBe(500);
                expect(finish).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ inserted: 1 }));
            } finally {
                finish.mockRestore();
            }
            expect(await activeTransactions(owner)).toEqual(before);
            expect(await history(owner)).toEqual(imports);
            expect(await activeAccountCount(owner)).toBe(1);
            expect((await upload(owner.token, csv, fields, 'cartao.csv')).status).toBe(201);
        });

        it('preserva o envio com arquivo diferente, arquivo inválido, destino inexistente ou moeda incompatível', async () => {
            const owner = await harness.signUp('replace-invalid');
            const first = await upload(owner.token, file);
            const replacesImportId = String(first.body['id']);
            const accounts = harness.app.get(FinancialAccountService, { strict: false });
            const usd = await harness.inCompany(owner.company.id, () =>
                accounts.createFileAccount({ name: 'Dollar', kind: 'checking', currency: 'USD' })
            );
            const before = await activeTransactions(owner);
            const imports = await history(owner);
            expect(await upload(owner.token, Buffer.concat([file, Buffer.from('\n')]), { ...newAccount, replacesImportId })).toMatchObject(
                conflict
            );
            expect((await upload(owner.token, Buffer.from('<OFX></OFX>'), { ...newAccount, replacesImportId })).status).toBe(422);
            expect(await upload(owner.token, file, { accountId: crypto.randomUUID(), replacesImportId })).toMatchObject({
                status: 404,
                body: { type: 'transactions.account_not_found' }
            });
            expect(await upload(owner.token, file, { accountId: usd.id, replacesImportId })).toMatchObject({
                status: 422,
                body: { type: 'imports.currency_mismatch' }
            });
            expect(await history(owner)).toEqual(imports);
            expect(await activeTransactions(owner)).toEqual(before);
            expect(await activeAccountCount(owner)).toBe(2);
        });

        it('preserva a origem se a empresa não tem vaga para uma nova conta', async () => {
            const owner = await harness.signUp('replace-limit');
            const accounts = harness.app.get(FinancialAccountService, { strict: false });
            const originAccount = await harness.inCompany(owner.company.id, async () => {
                const source = await accounts.createFileAccount({ name: 'Origem', kind: 'credit_card', currency: 'BRL' });
                for (let index = 1; index < MAX_ACCOUNTS_PER_COMPANY; index++) {
                    await accounts.createFileAccount({ name: 'Conta ' + String(index), kind: 'checking', currency: 'BRL' });
                }
                return source;
            });
            const first = await upload(owner.token, file, { accountId: originAccount.id });
            expect(first.status).toBe(201);
            const before = await activeTransactions(owner);
            const imports = await history(owner);
            const result = await upload(owner.token, file, { ...newAccount, replacesImportId: String(first.body['id']) });
            expect(result).toMatchObject({ status: 422, body: { type: 'transactions.limit_reached' } });
            expect(await activeTransactions(owner)).toEqual(before);
            expect(await history(owner)).toEqual(imports);
            expect(await activeAccountCount(owner)).toBe(MAX_ACCOUNTS_PER_COMPANY);
        });

        it('não revela a importação de outra empresa nem altera as contas', async () => {
            const owner = await harness.signUp('replace-owner');
            const other = await harness.signUp('replace-other');
            const first = await upload(owner.token, file);
            const before = await activeTransactions(owner);
            const response = await upload(other.token, file, { ...newAccount, replacesImportId: String(first.body['id']) });
            expect(response).toMatchObject({ status: 404, body: { type: 'imports.import_not_found' } });
            expect(await activeTransactions(owner)).toEqual(before);
            expect(await activeAccountCount(other)).toBe(0);
            expect(await history(other)).toEqual([]);
            const otherImport = await upload(other.token, file);
            const destination = await upload(owner.token, file, {
                accountId: String(otherImport.body['accountId']),
                replacesImportId: String(first.body['id'])
            });
            expect(destination).toMatchObject({ status: 404, body: { type: 'transactions.account_not_found' } });
            expect(await activeTransactions(owner)).toEqual(before);
            expect(await history(owner)).toHaveLength(1);
            expect(await history(other)).toHaveLength(1);
        });
    });

    it('A, B, desfazer B volta ao valor de A, remove linha de B mesmo recategorizada, preserva categoria de A e repetir não muda nada', async () => {
        const owner: Account = await harness.signUp('ab_undo_b');
        const leisureId: string = await categoryIdByKey(owner, 'leisure');
        const eatingOutId: string = await categoryIdByKey(owner, 'eating_out');

        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER *TRIP' },
                { date: '20260911', amount: '-25.00', id: 'F2', memo: 'COMPRA QUALQUER' }
            ])
        );
        expect(impA.status).toBe(201);
        const afterA: StoredTransaction[] = await activeTransactions(owner);
        const f1: StoredTransaction = afterA.find((row) => row.externalId === 'ofx:F1')!;
        const f2: StoredTransaction = afterA.find((row) => row.externalId === 'ofx:F2')!;
        await harness.call(owner.token, 'PATCH', `/spending/transactions/${f1.id}`, { categoryId: leisureId });

        const impB: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-65.00', id: 'F1', memo: 'UBER *TRIP' },
                { date: '20260911', amount: '-30.00', id: 'F2', memo: 'NETFLIX.COM' },
                { date: '20260912', amount: '-18.00', id: 'F3', memo: 'CAFE CENTRAL' }
            ])
        );
        expect(impB.status).toBe(201);
        const afterB: StoredTransaction[] = await activeTransactions(owner);
        const f3: StoredTransaction = afterB.find((row) => row.externalId === 'ofx:F3')!;
        expect(afterB.find((row) => row.id === f1.id)).toMatchObject({ amountMinor: -6500, systemKey: 'leisure', categorySource: 'user' });
        expect(afterB.find((row) => row.id === f2.id)).toMatchObject({
            amountMinor: -3000,
            description: 'NETFLIX.COM',
            systemKey: 'subscriptions',
            categorySource: 'dictionary'
        });

        await harness.call(owner.token, 'PATCH', `/spending/transactions/${f2.id}`, { categoryId: eatingOutId });
        await harness.call(owner.token, 'PATCH', `/spending/transactions/${f3.id}`, { categoryId: eatingOutId });

        const firstUndo = await undo(owner.token, String(impB.body['id']));
        expect(firstUndo.status).toBe(200);
        expect(firstUndo.body).toEqual({ removed: 1, restored: 2, skipped: [] });

        const afterUndo: StoredTransaction[] = await activeTransactions(owner);
        expect(afterUndo).toHaveLength(2);
        expect(afterUndo.find((row) => row.id === f1.id)).toMatchObject({
            amountMinor: -5000,
            description: 'UBER *TRIP',
            systemKey: 'leisure',
            categorySource: 'user'
        });
        expect(afterUndo.find((row) => row.id === f2.id)).toMatchObject({
            amountMinor: -2500,
            description: 'COMPRA QUALQUER',
            systemKey: 'eating_out',
            categorySource: 'user'
        });

        const secondUndo = await undo(owner.token, String(impB.body['id']));
        expect(secondUndo.status).toBe(200);
        expect(secondUndo.body).toEqual({ removed: 0, restored: 0, skipped: [] });
        expect(await activeTransactions(owner)).toEqual(afterUndo);
    });

    it('A, B, desfazer A mantém o lançamento que B atualizou com os dados de B e depois desfazer B remove tudo', async () => {
        const owner: Account = await harness.signUp('ab_undo_a_update');
        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'F1', memo: 'COMPRA A' },
                { date: '20260911', amount: '-20.00', id: 'F2', memo: 'SO DE A' }
            ])
        );
        const impB: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-65.00', id: 'F1', memo: 'COMPRA B' },
                { date: '20260912', amount: '-10.00', id: 'F3', memo: 'SO DE B' }
            ])
        );

        const undoA = await undo(owner.token, String(impA.body['id']));
        expect(undoA.status).toBe(200);
        expect(undoA.body).toEqual({ removed: 1, restored: 0, skipped: [] });
        const afterUndoA: StoredTransaction[] = await activeTransactions(owner);
        expect(afterUndoA).toMatchObject([
            { externalId: 'ofx:F1', importId: impB.body['id'], amountMinor: -6500, description: 'COMPRA B' },
            { externalId: 'ofx:F3', importId: impB.body['id'], amountMinor: -1000, description: 'SO DE B' }
        ]);
        expect(await activeAccountCount(owner)).toBe(1);

        const undoB = await undo(owner.token, String(impB.body['id']));
        expect(undoB.status).toBe(200);
        expect(undoB.body).toEqual({ removed: 2, restored: 0, skipped: [] });
        expect(await activeTransactions(owner)).toEqual([]);
        expect(await activeAccountCount(owner)).toBe(0);
    });

    it('OFX A seguido de CSV B (dedup E2): desfazer A mantém o lançamento com os dados de B e categoria do usuário; desfazer B remove', async () => {
        const owner: Account = await harness.signUp('ofx_csv_undo_a');
        const leisureId: string = await categoryIdByKey(owner, 'leisure');

        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260908', amount: '-20.00', id: 'F2', memo: 'Padaria' },
                { date: '20260910', amount: '-32.50', id: 'F1', memo: 'Uber *Trip' },
                { date: '20260915', amount: '-40.00', id: 'F3', memo: 'Mercado' }
            ])
        );
        const uberRow: StoredTransaction = (await activeTransactions(owner)).find((row) => row.externalId === 'ofx:F1')!;
        await harness.call(owner.token, 'PATCH', `/spending/transactions/${uberRow.id}`, { categoryId: leisureId });

        const impB: Reply = await upload(
            owner.token,
            cardCsv([
                { date: '2026-09-09', title: 'Cafe Central', amount: '15.00' },
                { date: '2026-09-11', title: 'Uber', amount: '32.50' }
            ]),
            {},
            'fatura.csv'
        );
        expect(impB.body).toMatchObject({ inserted: 1, duplicates: 1 });

        const undoA = await undo(owner.token, String(impA.body['id']));
        expect(undoA.status).toBe(200);
        expect(undoA.body).toEqual({ removed: 2, restored: 1, skipped: [] });
        const afterUndoA: StoredTransaction[] = await activeTransactions(owner);
        expect(afterUndoA).toHaveLength(2);
        expect(afterUndoA.find((row) => row.id === uberRow.id)).toMatchObject({
            importId: impB.body['id'],
            source: 'csv',
            date: '2026-09-11',
            amountMinor: -3250,
            description: 'Uber',
            systemKey: 'leisure',
            categorySource: 'user'
        });

        const undoB = await undo(owner.token, String(impB.body['id']));
        expect(undoB.status).toBe(200);
        expect(undoB.body).toEqual({ removed: 2, restored: 0, skipped: [] });
        expect(await activeTransactions(owner)).toEqual([]);
    });

    it('A, B, C, desfazer B e depois C devolve exatamente os valores e categoria automática de A', async () => {
        const owner: Account = await harness.signUp('abc_undo_b_then_c');
        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-10.00', id: 'F1', memo: 'COMPRA X' },
                { date: '20260911', amount: '-15.00', id: 'F2', memo: 'LANCHE' }
            ])
        );
        const initial: StoredTransaction[] = await activeTransactions(owner);
        const f1Id: string = initial.find((row) => row.externalId === 'ofx:F1')!.id;
        const f2Id: string = initial.find((row) => row.externalId === 'ofx:F2')!.id;

        const impB: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-20.00', id: 'F1', memo: 'NETFLIX.COM' },
                { date: '20260911', amount: '-25.00', id: 'F2', memo: 'LANCHE' }
            ])
        );
        const impC: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-30.00', id: 'F1', memo: 'NETFLIX.COM' },
                { date: '20260911', amount: '-25.00', id: 'F2', memo: 'LANCHE' }
            ])
        );
        expect([impA.status, impB.status, impC.status]).toEqual([201, 201, 201]);

        const undoB = await undo(owner.token, String(impB.body['id']));
        expect(undoB.status).toBe(200);
        expect(undoB.body.removed).toBe(0);
        expect(undoB.body.restored).toBe(0);
        expect([...undoB.body.skipped].sort()).toEqual([f1Id, f2Id].sort());
        const afterUndoB: StoredTransaction[] = await activeTransactions(owner);
        expect(afterUndoB.find((row) => row.id === f1Id)).toMatchObject({
            amountMinor: -3000,
            description: 'NETFLIX.COM',
            systemKey: 'subscriptions'
        });
        expect(afterUndoB.find((row) => row.id === f2Id)).toMatchObject({ amountMinor: -2500 });

        const undoC = await undo(owner.token, String(impC.body['id']));
        expect(undoC.status).toBe(200);
        expect(undoC.body).toEqual({ removed: 0, restored: 2, skipped: [] });
        const afterUndoC: StoredTransaction[] = await activeTransactions(owner);
        expect(afterUndoC.find((row) => row.id === f1Id)).toMatchObject({
            amountMinor: -1000,
            description: 'COMPRA X',
            systemKey: null,
            categorySource: 'none'
        });
        expect(afterUndoC.find((row) => row.id === f2Id)).toMatchObject({ amountMinor: -1500, description: 'LANCHE' });
    });

    it('conta uma correção de valor sem inserir e restaura o valor antigo ao desfazer', async () => {
        const owner: Account = await harness.signUp('corrected_amount');
        const entry: OfxEntry = { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER' };
        const original: Reply = await upload(owner.token, cardOfx([entry]));
        expect(original.body).toMatchObject({ inserted: 1, updated: 0 });
        const corrected: Reply = await upload(owner.token, cardOfx([{ ...entry, amount: '-65.00' }]));
        expect(corrected.body).toMatchObject({ inserted: 0, updated: 1, duplicates: 1 });
        expect(await activeTransactions(owner)).toMatchObject([{ amountMinor: -6500 }]);

        const undone = await undo(owner.token, String(corrected.body['id']));
        expect(undone.body).toEqual({ removed: 0, restored: 1, skipped: [] });
        expect(await activeTransactions(owner)).toMatchObject([{ amountMinor: -5000, importId: original.body['id'] }]);
    });

    it('arquivo reenviado igual: desfazer B não tira nada; desfazer A mantém tudo em B e depois desfazer B remove', async () => {
        const file: Buffer = cardOfx([
            { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER' },
            { date: '20260911', amount: '-15.00', id: 'F2', memo: 'CAFE' }
        ]);

        const ownerBFirst: Account = await harness.signUp('resend_undo_b');
        const a1: Reply = await upload(ownerBFirst.token, file);
        const b1: Reply = await upload(ownerBFirst.token, file);
        expect(b1.body).toMatchObject({ inserted: 0, updated: 0, duplicates: 2 });
        expect((await undo(ownerBFirst.token, String(b1.body['id']))).body).toEqual({ removed: 0, restored: 0, skipped: [] });
        expect(await activeTransactions(ownerBFirst)).toHaveLength(2);
        expect((await activeTransactions(ownerBFirst)).every((row) => row.importId === a1.body['id'])).toBe(true);

        const ownerAFirst: Account = await harness.signUp('resend_undo_a');
        const a2: Reply = await upload(ownerAFirst.token, file);
        const b2: Reply = await upload(ownerAFirst.token, file);
        expect((await undo(ownerAFirst.token, String(a2.body['id']))).body).toEqual({ removed: 0, restored: 0, skipped: [] });
        const kept: StoredTransaction[] = await activeTransactions(ownerAFirst);
        expect(kept).toHaveLength(2);
        expect(kept.every((row) => row.importId === b2.body['id'])).toBe(true);
        expect(await activeAccountCount(ownerAFirst)).toBe(1);

        expect((await undo(ownerAFirst.token, String(b2.body['id']))).body).toEqual({ removed: 2, restored: 0, skipped: [] });
        expect(await activeTransactions(ownerAFirst)).toEqual([]);
        expect(await activeAccountCount(ownerAFirst)).toBe(0);
    });

    it('valor alterado à mão depois de B permanece e volta em skipped, enquanto o resto de B é revertido', async () => {
        const owner: Account = await harness.signUp('manual_edit_after_b');
        await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER' },
                { date: '20260911', amount: '-20.00', id: 'F2', memo: 'PADARIA' }
            ])
        );
        const impB: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-65.00', id: 'F1', memo: 'UBER' },
                { date: '20260911', amount: '-30.00', id: 'F2', memo: 'PADARIA' }
            ])
        );
        const rows: StoredTransaction[] = await activeTransactions(owner);
        const f1: StoredTransaction = rows.find((row) => row.externalId === 'ofx:F1')!;
        const f2: StoredTransaction = rows.find((row) => row.externalId === 'ofx:F2')!;
        await harness.pg.query('UPDATE "Transactions" SET "amountMinor" = -9999 WHERE "id" = $1', [f1.id]);

        const result = await undo(owner.token, String(impB.body['id']));

        expect(result.status).toBe(200);
        expect(result.body).toEqual({ removed: 0, restored: 1, skipped: [f1.id] });
        const after: StoredTransaction[] = await activeTransactions(owner);
        expect(after.find((row) => row.id === f1.id)?.amountMinor).toBe(-9999);
        expect(after.find((row) => row.id === f2.id)?.amountMinor).toBe(-2000);
    });

    it('desfazer nunca apaga lançamento de conexão bancária, digitado à mão nem de outro arquivo', async () => {
        const owner: Account = await harness.signUp('protect_other_sources');
        const accounts = harness.app.get(FinancialAccountService, { strict: false });
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        const bankAcc = await harness.inCompany(owner.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'malvo',
                externalId: 'malvo:acc-1',
                kind: 'credit_card',
                name: 'Nubank Banco',
                institutionName: 'Nubank',
                numberLast4: '4321',
                currency: 'BRL'
            })
        );
        await harness.inCompany(owner.company.id, async () =>
            ingestion.ingest({
                accountId: bankAcc.id,
                source: 'bank_connection',
                items: [{ externalId: 'malvo:1', date: '2026-09-10', amountMinor: -5000, currency: 'BRL', description: 'COMPRA BANCO' }]
            })
        );
        await harness.inCompany(owner.company.id, async () =>
            ingestion.ingest({
                accountId: bankAcc.id,
                source: 'manual',
                items: [{ externalId: 'manual:1', date: '2026-09-11', amountMinor: -1200, currency: 'BRL', description: 'DINHEIRO' }]
            })
        );
        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'A1', memo: 'COMPRA BANCO' },
                { date: '20260912', amount: '-30.00', id: 'A2', memo: 'SO DE A' }
            ]),
            { accountId: bankAcc.id }
        );
        const impB: Reply = await upload(owner.token, cardOfx([{ date: '20260913', amount: '-40.00', id: 'B1', memo: 'SO DE B' }]), {
            accountId: bankAcc.id
        });

        const result = await undo(owner.token, String(impA.body['id']));

        expect(result.status).toBe(200);
        expect(result.body).toEqual({ removed: 1, restored: 0, skipped: [] });
        const kept: StoredTransaction[] = await activeTransactions(owner);
        expect(kept.map((row) => [row.source, row.externalId, row.absorbedImportId])).toEqual([
            ['bank_connection', 'malvo:1', null],
            ['manual', 'manual:1', null],
            ['ofx', 'ofx:B1', null]
        ]);
        expect(impB.status).toBe(201);
    });

    it('dois toques simultâneos no mesmo desfazer executam a reversão exatamente uma vez', async () => {
        const owner: Account = await harness.signUp('concurrent_double_undo');
        await upload(owner.token, cardOfx([{ date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER' }]));
        const impB: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-65.00', id: 'F1', memo: 'UBER' },
                { date: '20260911', amount: '-15.00', id: 'F2', memo: 'CAFE' }
            ])
        );
        const idB: string = String(impB.body['id']);

        const [first, second] = await Promise.all([undo(owner.token, idB), undo(owner.token, idB)]);

        expect([first.status, second.status]).toEqual([200, 200]);
        const sorted: UndoReply[] = [first.body, second.body].sort((left, right) => left.removed - right.removed);
        expect(sorted).toEqual([
            { removed: 0, restored: 0, skipped: [] },
            { removed: 1, restored: 1, skipped: [] }
        ]);
        expect(await activeTransactions(owner)).toMatchObject([{ externalId: 'ofx:F1', amountMinor: -5000 }]);
    });

    it('desfazer A enquanto outro envio B da mesma conta roda mantém os dados de B sem corromper nem perder linhas', async () => {
        const owner: Account = await harness.signUp('concurrent_undo_and_import');
        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER' },
                { date: '20260911', amount: '-20.00', id: 'F2', memo: 'SO DE A' }
            ])
        );
        const fileB: Buffer = cardOfx([
            { date: '20260910', amount: '-65.00', id: 'F1', memo: 'UBER' },
            { date: '20260912', amount: '-30.00', id: 'F3', memo: 'SO DE B' }
        ]);

        const [undone, imported] = await Promise.all([undo(owner.token, String(impA.body['id'])), upload(owner.token, fileB)]);

        expect([undone.status, imported.status]).toEqual([200, 201]);
        expect(await activeAccountCount(owner)).toBe(1);
        expect(await activeTransactions(owner)).toMatchObject([
            { externalId: 'ofx:F1', amountMinor: -6500 },
            { externalId: 'ofx:F3', amountMinor: -3000 }
        ]);
    });

    it('desfazer limpa conta criada sem outro uso e reverte o final do número preenchido quando não há envio posterior', async () => {
        const soloOwner: Account = await harness.signUp('undo_created_account');
        const solo: Reply = await upload(soloOwner.token, cardOfx([{ date: '20260910', amount: '-50.00', id: 'S1', memo: 'UBER' }]));
        expect(await activeAccountCount(soloOwner)).toBe(1);

        expect((await undo(soloOwner.token, String(solo.body['id']))).body).toEqual({ removed: 1, restored: 0, skipped: [] });
        expect(await activeAccountCount(soloOwner)).toBe(0);
        expect((await undo(soloOwner.token, String(solo.body['id']))).body).toEqual({ removed: 0, restored: 0, skipped: [] });

        const last4Owner: Account = await harness.signUp('undo_filled_last4');
        const csvA: Reply = await upload(last4Owner.token, cardCsv([{ date: '2026-09-09', title: 'Uber', amount: '32.50' }]), {}, 'a.csv');
        const accountId: string = String(csvA.body['accountId']);
        const ofxB: Reply = await upload(
            last4Owner.token,
            cardOfx([{ date: '20260910', amount: '-15.00', id: 'L1', memo: 'CAFE' }], '4321')
        );
        const ofxC: Reply = await upload(
            last4Owner.token,
            cardOfx([{ date: '20260911', amount: '-25.00', id: 'L2', memo: 'DOCE' }], '4321')
        );
        expect([ofxB.body['accountId'], ofxC.body['accountId']]).toEqual([accountId, accountId]);

        const readLast4 = async (): Promise<string | null> => {
            const result = await harness.pg.query<{ numberLast4: string | null }>(
                'SELECT "numberLast4" FROM "FinancialAccounts" WHERE "id" = $1',
                [accountId]
            );
            return result.rows[0]?.numberLast4 ?? null;
        };

        expect(await readLast4()).toBe('4321');
        await undo(last4Owner.token, String(ofxB.body['id']));
        expect(await readLast4()).toBe('4321');
        await undo(last4Owner.token, String(ofxC.body['id']));
        expect(await readLast4()).toBeNull();
        expect(await activeAccountCount(last4Owner)).toBe(1);
    });

    it('finish com sucesso não tira lote de undone, rollback pode marcar failed e ingestão em lote desfeito é recusada', async () => {
        const owner: Account = await harness.signUp('undo_during_ingest');
        const accounts = harness.app.get(FinancialAccountService, { strict: false });
        const imports = harness.app.get(TransactionImportService, { strict: false });
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        const account = await harness.inCompany(owner.company.id, async () =>
            accounts.createFileAccount({ kind: 'credit_card', name: 'Nubank', institutionName: 'Nubank', currency: 'BRL' })
        );
        const record = await harness.inCompany(owner.company.id, async () =>
            imports.record({
                accountId: account.id,
                format: 'ofx',
                channel: 'upload',
                fileName: 'a.ofx',
                fileSha256: 'a'.repeat(64),
                rows: 1
            })
        );

        await harness.inCompany(owner.company.id, async () => imports.undo(record.id));

        await expect(
            harness.inCompany(owner.company.id, async () =>
                ingestion.ingest({
                    accountId: account.id,
                    source: 'ofx',
                    importId: record.id,
                    items: [{ externalId: 'ofx:late', date: '2026-09-10', amountMinor: -5000, currency: 'BRL', description: 'ATRASADA' }]
                })
            )
        ).rejects.toMatchObject({ code: 'imports.import_not_found' });
        expect(await activeTransactions(owner)).toEqual([]);

        const completedAttempt = await harness.inCompany(owner.company.id, async () =>
            imports.finish(record.id, { inserted: 1, duplicates: 0, rejected: 0 })
        );
        expect(completedAttempt).toMatchObject({ id: record.id, status: 'undone', inserted: 0 });
        const afterSuccess = await harness.pg.query<{ status: string; inserted: number }>(
            'SELECT "status", "inserted" FROM "TransactionImports" WHERE "id" = $1',
            [record.id]
        );
        expect(afterSuccess.rows[0]).toEqual({ status: 'undone', inserted: 0 });

        const failedAttempt = await harness.inCompany(owner.company.id, async () =>
            imports.finish(record.id, { inserted: 0, duplicates: 0, rejected: 0, status: 'failed' })
        );
        expect(failedAttempt).toMatchObject({ id: record.id, status: 'failed' });
    });

    it('ao entregar lançamentos para outro extrato, atualiza inserted e duplicates do novo dono no histórico', async () => {
        const owner: Account = await harness.signUp('handover_counts');
        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'H1', memo: 'UBER *TRIP' },
                { date: '20260911', amount: '-15.00', id: 'H2', memo: 'CAFE CENTRAL' }
            ])
        );
        expect(impA.body).toMatchObject({ inserted: 2, duplicates: 0 });

        const impB: Reply = await upload(
            owner.token,
            cardCsv([
                { date: '2026-09-10', title: 'Uber', amount: '50.00' },
                { date: '2026-09-11', title: 'Cafe Central', amount: '15.00' }
            ]),
            {},
            'fatura.csv'
        );
        expect(impB.body).toMatchObject({ inserted: 0, duplicates: 2 });

        expect((await undo(owner.token, String(impA.body['id']))).status).toBe(200);

        const listed = await harness.call<{ data: { id: string; inserted: number; duplicates: number }[] }>(
            owner.token,
            'GET',
            '/spending/imports'
        );
        expect(listed.body.data.find((item) => item.id === impB.body['id'])).toMatchObject({ inserted: 2, duplicates: 0 });

        const undoB = await undo(owner.token, String(impB.body['id']));
        expect(undoB.body).toEqual({ removed: 2, restored: 0, skipped: [] });
        expect(await activeTransactions(owner)).toEqual([]);
    });

    it('trava os lançamentos ao ler no desfazer e não sobrescreve categoria salva pela pessoa em paralelo', async () => {
        const owner: Account = await harness.signUp('undo_locks_category_patch');
        const leisureId: string = await categoryIdByKey(owner, 'leisure');
        await upload(owner.token, cardOfx([{ date: '20260910', amount: '-50.00', id: 'L1', memo: 'UBER *TRIP' }]));
        const impB: Reply = await upload(owner.token, cardOfx([{ date: '20260910', amount: '-65.00', id: 'L1', memo: 'NETFLIX.COM' }]));
        const tx: StoredTransaction = (await activeTransactions(owner))[0]!;

        await harness.pg.query('BEGIN');
        let undoing: Promise<{ status: number; body: UndoReply }> | null = null;
        try {
            await harness.pg.query(
                'UPDATE "Transactions" SET "categoryId" = $1, "categorySource" = \'user\', "ruleId" = NULL WHERE "id" = $2',
                [leisureId, tx.id]
            );
            undoing = undo(owner.token, String(impB.body['id']));
            await vi.waitFor(
                async () => {
                    const waiting = await harness.pg.query<{ total: number }>(
                        `SELECT count(*)::int AS total
                           FROM pg_locks l
                           JOIN pg_stat_activity a ON a.pid = l.pid
                          WHERE a.datname = current_database()
                            AND NOT l.granted
                            AND a.pid <> pg_backend_pid()
                            AND a.query ILIKE '%from "Transactions"%for update%'`
                    );
                    expect(waiting.rows[0]?.total).toBeGreaterThan(0);
                },
                { timeout: 5000, interval: 20 }
            );
            await harness.pg.query('COMMIT');
        } catch (error: unknown) {
            await harness.pg.query('ROLLBACK');
            throw error;
        }

        const result = await undoing;
        expect(result.status).toBe(200);
        expect(result.body).toEqual({ removed: 0, restored: 1, skipped: [] });
        expect(await activeTransactions(owner)).toMatchObject([
            { id: tx.id, amountMinor: -5000, description: 'UBER *TRIP', systemKey: 'leisure', categorySource: 'user' }
        ]);
    });

    it('quando a regra que categorizava A foi apagada antes de desfazer B, volta sem categoria e sem ruleId órfão', async () => {
        const owner: Account = await harness.signUp('deleted_rule_undo');
        const leisureId: string = await categoryIdByKey(owner, 'leisure');
        await upload(owner.token, cardOfx([{ date: '20260908', amount: '-10.00', id: 'SEED', memo: 'MERCADO DA ESQUINA' }]));
        const seed: StoredTransaction = (await activeTransactions(owner))[0]!;
        const patched = await harness.call<{ rule: { id: string } | null }>(owner.token, 'PATCH', `/spending/transactions/${seed.id}`, {
            categoryId: leisureId,
            rule: { scope: 'description' }
        });
        const ruleId: string = patched.body.rule?.id ?? '';
        expect(ruleId.length).toBeGreaterThan(0);

        await upload(owner.token, cardOfx([{ date: '20260910', amount: '-50.00', id: 'R1', memo: 'MERCADO DA ESQUINA' }]));
        const impB: Reply = await upload(owner.token, cardOfx([{ date: '20260910', amount: '-65.00', id: 'R1', memo: 'NETFLIX.COM' }]));
        const r1: StoredTransaction = (await activeTransactions(owner)).find((row) => row.externalId === 'ofx:R1')!;

        expect((await harness.call(owner.token, 'DELETE', `/spending/rules/${ruleId}`)).status).toBe(200);
        const undone = await undo(owner.token, String(impB.body['id']));
        expect(undone.status).toBe(200);
        expect(undone.body).toEqual({ removed: 0, restored: 1, skipped: [] });

        const stored = await harness.pg.query<{
            amountMinor: string;
            description: string;
            categoryId: string | null;
            categorySource: string;
            ruleId: string | null;
        }>('SELECT "amountMinor", "description", "categoryId", "categorySource", "ruleId" FROM "Transactions" WHERE "id" = $1', [r1.id]);
        expect(stored.rows[0]).toEqual({
            amountMinor: '-5000',
            description: 'MERCADO DA ESQUINA',
            categoryId: null,
            categorySource: 'none',
            ruleId: null
        });
    });

    it('em A (OFX 50), B (OFX 65), C (csv:nubank:X 65): desfazer B e A preserva identidade de C e reenviar X a 70 dá 70; desfazer B e C devolve A', async () => {
        const imports = harness.app.get(TransactionImportService, { strict: false });
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });

        const setup = async (tag: string): Promise<{ owner: Account; impA: string; impB: string; impC: string; accountId: string }> => {
            const owner: Account = await harness.signUp(tag);
            const impA: Reply = await upload(
                owner.token,
                cardOfx([
                    { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER *TRIP' },
                    { date: '20260912', amount: '-10.00', id: 'F2', memo: 'PADARIA' }
                ])
            );
            const accountId: string = String(impA.body['accountId']);
            const impB: Reply = await upload(
                owner.token,
                cardOfx([
                    { date: '20260910', amount: '-65.00', id: 'F1', memo: 'UBER *TRIP B' },
                    { date: '20260912', amount: '-10.00', id: 'F2', memo: 'PADARIA' }
                ])
            );
            const impC = await harness.inCompany(owner.company.id, async () => {
                const recorded = await imports.record({
                    accountId,
                    format: 'csv_nubank_card',
                    channel: 'upload',
                    fileName: 'c.csv',
                    fileSha256: 'c'.repeat(64),
                    rows: 2,
                    periodStart: '2026-09-09',
                    periodEnd: '2026-09-12'
                });
                const ingested = await ingestion.ingest({
                    accountId,
                    source: 'csv',
                    importId: recorded.id,
                    items: [
                        { externalId: 'csv:nubank:X', date: '2026-09-11', amountMinor: -6500, currency: 'BRL', description: 'Uber' },
                        { externalId: 'csv:nubank:Y', date: '2026-09-09', amountMinor: -1200, currency: 'BRL', description: 'Lanche' }
                    ]
                });
                expect(ingested).toMatchObject({ inserted: 1, duplicates: 1 });
                return imports.finish(recorded.id, { inserted: 1, duplicates: 1, rejected: 0 });
            });
            return { owner, impA: String(impA.body['id']), impB: String(impB.body['id']), impC: impC.id, accountId };
        };

        const keepC = await setup('third_identity_keep_c');
        expect((await undo(keepC.owner.token, keepC.impB)).status).toBe(200);
        expect((await undo(keepC.owner.token, keepC.impA)).status).toBe(200);

        const afterKeepC: StoredTransaction[] = await activeTransactions(keepC.owner);
        expect(afterKeepC.find((row) => row.externalId === 'csv:nubank:X')).toMatchObject({
            importId: keepC.impC,
            source: 'csv',
            externalId: 'csv:nubank:X',
            date: '2026-09-11',
            description: 'Uber',
            amountMinor: -6500
        });

        await harness.inCompany(keepC.owner.company.id, async () => {
            const impD = await imports.record({
                accountId: keepC.accountId,
                format: 'csv_nubank_card',
                channel: 'upload',
                fileName: 'c-v2.csv',
                fileSha256: 'd'.repeat(64),
                rows: 1,
                periodStart: '2026-09-11',
                periodEnd: '2026-09-11'
            });
            const res = await ingestion.ingest({
                accountId: keepC.accountId,
                source: 'csv',
                importId: impD.id,
                items: [{ externalId: 'csv:nubank:X', date: '2026-09-11', amountMinor: -7000, currency: 'BRL', description: 'Uber' }]
            });
            expect(res).toMatchObject({ inserted: 0, updated: 1 });
            await imports.finish(impD.id, { inserted: 0, duplicates: 1, rejected: 0 });
        });
        const afterResend: StoredTransaction[] = (await activeTransactions(keepC.owner)).filter((row) => row.description === 'Uber');
        expect(afterResend).toHaveLength(1);
        expect(afterResend[0]?.amountMinor).toBe(-7000);

        const keepA = await setup('third_identity_keep_a');
        expect((await undo(keepA.owner.token, keepA.impB)).status).toBe(200);
        expect((await undo(keepA.owner.token, keepA.impC)).status).toBe(200);
        const afterKeepA: StoredTransaction[] = await activeTransactions(keepA.owner);
        expect(afterKeepA.find((row) => row.externalId === 'ofx:F1')).toMatchObject({
            importId: keepA.impA,
            source: 'ofx',
            externalId: 'ofx:F1',
            date: '2026-09-10',
            description: 'UBER *TRIP',
            amountMinor: -5000
        });
    });

    it('edição manual no meio entre B e C: desfazer B e depois C mantém o valor editado pela pessoa (99) em vez de voltar para A (50)', async () => {
        const owner: Account = await harness.signUp('manual_edit_between_b_and_c');
        await upload(owner.token, cardOfx([{ date: '20260910', amount: '-50.00', id: 'M1', memo: 'UBER' }]));
        const impB: Reply = await upload(owner.token, cardOfx([{ date: '20260910', amount: '-65.00', id: 'M1', memo: 'UBER' }]));
        const tx: StoredTransaction = (await activeTransactions(owner))[0]!;
        await harness.pg.query('UPDATE "Transactions" SET "amountMinor" = -9900 WHERE "id" = $1', [tx.id]);
        const impC: Reply = await upload(owner.token, cardOfx([{ date: '20260910', amount: '-80.00', id: 'M1', memo: 'UBER' }]));

        expect((await undo(owner.token, String(impB.body['id']))).status).toBe(200);
        expect((await undo(owner.token, String(impC.body['id']))).status).toBe(200);

        expect(await activeTransactions(owner)).toMatchObject([{ id: tx.id, amountMinor: -9900 }]);
    });

    it('mesmo dia e valor com três descrições (UBER, UBER TRIP, UBER DO BRASIL): desfazer A e reenviar C não duplica', async () => {
        const owner: Account = await harness.signUp('third_name_same_day');
        const impA: Reply = await upload(owner.token, cardCsv([{ date: '2026-09-10', title: 'UBER', amount: '32.50' }]), {}, 'a.csv');
        const accountId: string = String(impA.body['accountId']);
        const impB: Reply = await upload(
            owner.token,
            cardCsv([{ date: '2026-09-10', title: 'UBER TRIP', amount: '32.50' }]),
            { accountId },
            'b.csv'
        );
        const impC: Reply = await upload(
            owner.token,
            cardCsv([{ date: '2026-09-10', title: 'UBER DO BRASIL', amount: '32.50' }]),
            { accountId },
            'c.csv'
        );
        expect([impA.body['inserted'], impB.body['duplicates'], impC.body['duplicates']]).toEqual([1, 1, 1]);

        expect((await undo(owner.token, String(impA.body['id']))).status).toBe(200);
        expect(await activeTransactions(owner)).toMatchObject([{ description: 'UBER TRIP', amountMinor: -3250 }]);

        const resendC: Reply = await upload(
            owner.token,
            cardCsv([{ date: '2026-09-10', title: 'UBER DO BRASIL', amount: '32.50' }]),
            { accountId },
            'c-resend.csv'
        );
        expect(resendC.status).toBe(201);
        expect(resendC.body).toMatchObject({ inserted: 0, duplicates: 1 });
        expect(await activeTransactions(owner)).toHaveLength(1);
    });

    it('envio que cria conta nova e falha na ingestão não deixa item falhou sem nome de conta no histórico', async () => {
        const owner: Account = await harness.signUp('failed_upload_new_account');
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        const spy = vi.spyOn(ingestion, 'ingest').mockRejectedValueOnce(new Error('boom'));
        try {
            const failed: Reply = await upload(owner.token, cardOfx([{ date: '20260910', amount: '-50.00', id: 'X1', memo: 'UBER' }]));
            expect(failed.status).toBe(500);
        } finally {
            spy.mockRestore();
        }

        const listed = await harness.call<{ data: unknown[] }>(owner.token, 'GET', '/spending/imports');
        expect(listed.status).toBe(200);
        expect(listed.body.data).toEqual([]);
        expect(await activeAccountCount(owner)).toBe(0);
    });

    it('dois cafés iguais no mesmo dia não somem ao reenviar juntos após vínculos entre OFX e CSV', async () => {
        const ofxOnly: Account = await harness.signUp('dois_cafes_ofx');
        await upload(ofxOnly.token, cardOfx([{ date: '20260911', amount: '-5.00', id: 'F0', memo: 'CAFE' }]));
        await upload(ofxOnly.token, cardOfx([{ date: '20260911', amount: '-5.00', id: 'F1', memo: 'CAFE' }]));
        const bothOfx: Reply = await upload(
            ofxOnly.token,
            cardOfx([
                { date: '20260911', amount: '-5.00', id: 'F0', memo: 'CAFE' },
                { date: '20260911', amount: '-5.00', id: 'F1', memo: 'CAFE' }
            ])
        );
        expect(bothOfx.body).toMatchObject({ inserted: 1, duplicates: 1 });
        expect(await activeTransactions(ofxOnly)).toMatchObject([
            { externalId: 'ofx:F0', amountMinor: -500, description: 'CAFE' },
            { externalId: 'ofx:F1', amountMinor: -500, description: 'CAFE' }
        ]);

        const csvFirst: Account = await harness.signUp('dois_cafes_csv_ofx');
        await upload(csvFirst.token, cardCsv([{ date: '2026-09-11', title: 'CAFE', amount: '5.00' }]), {}, 'a.csv');
        await upload(csvFirst.token, cardOfx([{ date: '20260911', amount: '-5.00', id: 'F0', memo: 'CAFE' }]));
        await upload(csvFirst.token, cardOfx([{ date: '20260911', amount: '-5.00', id: 'F1', memo: 'CAFE' }]));
        const csvBoth: Reply = await upload(
            csvFirst.token,
            cardOfx([
                { date: '20260911', amount: '-5.00', id: 'F0', memo: 'CAFE' },
                { date: '20260911', amount: '-5.00', id: 'F1', memo: 'CAFE' }
            ])
        );
        expect(csvBoth.body).toMatchObject({ inserted: 1, duplicates: 1 });
        expect(await activeTransactions(csvFirst)).toHaveLength(2);

        const nextDay: Account = await harness.signUp('dois_cafes_dia_seguinte');
        await upload(
            nextDay.token,
            cardOfx([
                { date: '20260909', amount: '-1.00', id: 'E', memo: 'X' },
                { date: '20260911', amount: '-5.00', id: 'F0', memo: 'CAFE' },
                { date: '20260912', amount: '-3.00', id: 'E2', memo: 'Z' }
            ])
        );
        await upload(
            nextDay.token,
            cardOfx([
                { date: '20260911', amount: '-7.00', id: 'G0', memo: 'W' },
                { date: '20260912', amount: '-5.00', id: 'F1', memo: 'CAFE' },
                { date: '20260914', amount: '-2.00', id: 'G', memo: 'Y' }
            ])
        );
        const bothDays: Reply = await upload(
            nextDay.token,
            cardOfx([
                { date: '20260911', amount: '-5.00', id: 'F0', memo: 'CAFE' },
                { date: '20260912', amount: '-5.00', id: 'F1', memo: 'CAFE' }
            ])
        );
        expect(bothDays.body).toMatchObject({ inserted: 1, duplicates: 1 });
        const cafes: StoredTransaction[] = (await activeTransactions(nextDay)).filter((row) => row.description === 'CAFE');
        expect(cafes).toMatchObject([
            { externalId: 'ofx:F0', date: '2026-09-11', amountMinor: -500 },
            { externalId: 'ofx:F1', date: '2026-09-12', amountMinor: -500 }
        ]);
    });

    it('correção em OFX ligado por vínculo a CSV atualiza valor, data e descrição, preserva categoria da pessoa e reverte ao desfazer', async () => {
        const owner: Account = await harness.signUp('correcao_pelo_vinculo');
        const leisureId: string = await categoryIdByKey(owner, 'leisure');

        const impCsv: Reply = await upload(
            owner.token,
            cardCsv([{ date: '2026-09-11', title: 'RESTAURANTE', amount: '50.00' }]),
            {},
            'a.csv'
        );
        const tx: StoredTransaction = (await activeTransactions(owner))[0]!;
        await harness.call(owner.token, 'PATCH', `/spending/transactions/${tx.id}`, { categoryId: leisureId });

        const impOfx1: Reply = await upload(owner.token, cardOfx([{ date: '20260911', amount: '-50.00', id: 'F0', memo: 'RESTAURANTE' }]));
        const impOfx2: Reply = await upload(owner.token, cardOfx([{ date: '20260911', amount: '-55.00', id: 'F0', memo: 'RESTAURANTE' }]));
        expect(await activeTransactions(owner)).toMatchObject([
            { id: tx.id, date: '2026-09-11', amountMinor: -5500, description: 'RESTAURANTE', systemKey: 'leisure', categorySource: 'user' }
        ]);

        const impOfx3: Reply = await upload(owner.token, cardOfx([{ date: '20260914', amount: '-99.00', id: 'F0', memo: 'MERCADO LUA' }]));
        expect(await activeTransactions(owner)).toMatchObject([
            { id: tx.id, date: '2026-09-14', amountMinor: -9900, description: 'MERCADO LUA', systemKey: 'leisure', categorySource: 'user' }
        ]);

        expect((await undo(owner.token, String(impOfx3.body['id']))).body).toEqual({ removed: 0, restored: 1, skipped: [] });
        expect(await activeTransactions(owner)).toMatchObject([
            { id: tx.id, date: '2026-09-11', amountMinor: -5500, description: 'RESTAURANTE', systemKey: 'leisure', categorySource: 'user' }
        ]);

        expect((await undo(owner.token, String(impCsv.body['id']))).status).toBe(200);
        expect((await undo(owner.token, String(impOfx1.body['id']))).status).toBe(200);
        expect(await activeTransactions(owner)).toMatchObject([
            { id: tx.id, source: 'ofx', externalId: 'ofx:F0', amountMinor: -5500, systemKey: 'leisure', categorySource: 'user' }
        ]);

        expect((await undo(owner.token, String(impOfx2.body['id']))).body).toEqual({ removed: 1, restored: 0, skipped: [] });
        expect(await activeTransactions(owner)).toEqual([]);
        expect(await activeAccountCount(owner)).toBe(0);
    });

    it('identidade do primeiro extrato continua reconhecida após desfazer B enquanto A estiver ativo', async () => {
        const owner: Account = await harness.signUp('identidade_primeiro_extrato');
        const imports = harness.app.get(TransactionImportService, { strict: false });
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });

        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER *TRIP' },
                { date: '20260912', amount: '-10.00', id: 'F2', memo: 'PADARIA' }
            ])
        );
        const accountId: string = String(impA.body['accountId']);
        const impB: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-65.00', id: 'F1', memo: 'UBER *TRIP B' },
                { date: '20260912', amount: '-10.00', id: 'F2', memo: 'PADARIA' }
            ])
        );
        const impC = await harness.inCompany(owner.company.id, async () => {
            const recorded = await imports.record({
                accountId,
                format: 'csv_nubank_card',
                channel: 'upload',
                fileName: 'c.csv',
                fileSha256: 'e'.repeat(64),
                rows: 2,
                periodStart: '2026-09-09',
                periodEnd: '2026-09-12'
            });
            const ingested = await ingestion.ingest({
                accountId,
                source: 'csv',
                importId: recorded.id,
                items: [
                    { externalId: 'csv:nubank:X', date: '2026-09-11', amountMinor: -6500, currency: 'BRL', description: 'Uber' },
                    { externalId: 'csv:nubank:Y', date: '2026-09-09', amountMinor: -1200, currency: 'BRL', description: 'Lanche' }
                ]
            });
            expect(ingested).toMatchObject({ inserted: 1, duplicates: 1 });
            return imports.finish(recorded.id, { inserted: 1, duplicates: 1, rejected: 0 });
        });

        expect((await undo(owner.token, String(impB.body['id']))).status).toBe(200);

        const resendA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER *TRIP' },
                { date: '20260912', amount: '-10.00', id: 'F2', memo: 'PADARIA' }
            ])
        );
        expect(resendA.status).toBe(201);
        expect(resendA.body).toMatchObject({ inserted: 0, duplicates: 2 });
        expect(await activeTransactions(owner)).toHaveLength(3);

        expect((await undo(owner.token, String(resendA.body['id']))).status).toBe(200);
        expect((await undo(owner.token, String(impA.body['id']))).status).toBe(200);
        expect((await undo(owner.token, impC.id)).status).toBe(200);
        expect(await activeTransactions(owner)).toEqual([]);
        expect(await activeAccountCount(owner)).toBe(0);
    });

    it('finish de B após desfazer A entregar linhas soma o recebido sem sobrescrever inserted nem duplicates', async () => {
        const owner: Account = await harness.signUp('finish_soma_recebidos');
        const imports = harness.app.get(TransactionImportService, { strict: false });
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });

        const impA: Reply = await upload(
            owner.token,
            cardOfx([
                { date: '20260910', amount: '-50.00', id: 'S1', memo: 'UBER *TRIP' },
                { date: '20260911', amount: '-15.00', id: 'S2', memo: 'CAFE CENTRAL' }
            ])
        );
        const accountId: string = String(impA.body['accountId']);

        const impB = await harness.inCompany(owner.company.id, async () => {
            const recorded = await imports.record({
                accountId,
                format: 'csv_nubank_card',
                channel: 'upload',
                fileName: 'b.csv',
                fileSha256: 'b'.repeat(64),
                rows: 2,
                periodStart: '2026-09-10',
                periodEnd: '2026-09-11'
            });
            const ingested = await ingestion.ingest({
                accountId,
                source: 'csv',
                importId: recorded.id,
                items: [
                    { externalId: 'csv:s1', date: '2026-09-10', amountMinor: -5000, currency: 'BRL', description: 'Uber' },
                    { externalId: 'csv:s2', date: '2026-09-11', amountMinor: -1500, currency: 'BRL', description: 'Cafe Central' }
                ]
            });
            expect(ingested).toMatchObject({ inserted: 0, duplicates: 2 });
            return recorded;
        });

        expect((await undo(owner.token, String(impA.body['id']))).status).toBe(200);

        const finished = await harness.inCompany(owner.company.id, async () =>
            imports.finish(impB.id, { inserted: 0, duplicates: 2, rejected: 0 })
        );
        expect(finished).toMatchObject({ id: impB.id, status: 'completed', inserted: 2, duplicates: 0 });
        await assertCompletedImportCounts(owner);
    });

    it('sequências sorteadas com semente fixa não perdem compras, não ignoram valores corrigidos e zeram tudo ao desfazer', async () => {
        for (let seed = 1; seed <= 12; seed += 1) {
            await runSeedSequence(seed);
        }
    });
});

import { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

    it('arquivo reenviado igual: desfazer B não tira nada; desfazer A mantém tudo em B e depois desfazer B remove', async () => {
        const file: Buffer = cardOfx([
            { date: '20260910', amount: '-50.00', id: 'F1', memo: 'UBER' },
            { date: '20260911', amount: '-15.00', id: 'F2', memo: 'CAFE' }
        ]);

        const ownerBFirst: Account = await harness.signUp('resend_undo_b');
        const a1: Reply = await upload(ownerBFirst.token, file);
        const b1: Reply = await upload(ownerBFirst.token, file);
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
});

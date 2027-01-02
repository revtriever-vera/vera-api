import { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildQaStatementFiles } from '../../scripts/qa-statement-fixture-core';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { fixture } from '../support/statement-fixtures';
import { Account, AllocationHarness } from './support/allocation-harness';

interface Reply {
    readonly status: number;
    readonly body: Record<string, unknown>;
}

const TODAY: string = new Date().toISOString().slice(0, 10);
const MAPPING: string = JSON.stringify({
    delimiter: ';',
    hasHeader: true,
    dateColumn: 0,
    descriptionColumn: 1,
    amountColumn: 2,
    dateFormat: 'dd/MM/yyyy',
    decimalSeparator: ',',
    invertSign: false
});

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

function bankOfx(entries: readonly OfxEntry[], acctType: 'CHECKING' | 'SAVINGS', last4: string = '4321', bankId: string = '260'): Buffer {
    const transactions: string = entries
        .map(
            (entry: OfxEntry): string =>
                `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${entry.date}<TRNAMT>${entry.amount}<FITID>${entry.id}<MEMO>${entry.memo}</STMTTRN>`
        )
        .join('\n');
    return Buffer.from(
        `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL<BANKACCTFROM><BANKID>${bankId}<ACCTID>0001-${last4}<ACCTTYPE>${acctType}</BANKACCTFROM>` +
            `<BANKTRANLIST>${transactions}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
        'utf-8'
    );
}

function checkingOfx(entries: readonly OfxEntry[], last4: string = '4321', bankId: string = '260'): Buffer {
    return bankOfx(entries, 'CHECKING', last4, bankId);
}

function savingsOfx(entries: readonly OfxEntry[], last4: string = '4321', bankId: string = '260'): Buffer {
    return bankOfx(entries, 'SAVINGS', last4, bankId);
}

describe('statement import', () => {
    let harness: AllocationHarness;
    let origin: string;

    beforeAll(async () => {
        harness = await AllocationHarness.start('statement_import');
        const address: AddressInfo = (harness.app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function send(
        token: string | null,
        path: string,
        file: Buffer | null,
        fields: Record<string, string> = {},
        name = 'extrato.ofx'
    ): Promise<Reply> {
        const form: FormData = new FormData();
        for (const [key, value] of Object.entries(fields)) {
            form.append(key, value);
        }
        if (file !== null) {
            form.append('file', new Blob([new Uint8Array(file)]), name);
        }
        const response: Response = await fetch(`${origin}${path}`, {
            method: 'POST',
            body: form,
            headers: token === null ? {} : { authorization: `Bearer ${token}` }
        });
        return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    }

    async function count(owner: Account, table: string): Promise<number> {
        const result = await harness.pg.query<{ total: string }>(
            `SELECT count(*) AS total FROM "${table}" WHERE "companyId" = $1 AND "deletedAt" IS NULL`,
            [owner.company.id]
        );
        return Number(result.rows[0]?.total);
    }

    async function seedCanonical(owner: Account): Promise<string> {
        const dataset = new SpendingDatasetService().build(TODAY);
        const accounts = harness.app.get(FinancialAccountService, { strict: false });
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        let cardId: string = '';
        for (const spec of dataset.accounts) {
            const created = await harness.inCompany(owner.company.id, async () =>
                accounts.upsertProviderAccount({
                    provider: 'pluggy',
                    externalId: `acc-${spec.key}`,
                    kind: spec.kind,
                    name: spec.name,
                    institutionName: spec.institutionName,
                    numberLast4: spec.numberLast4,
                    currency: spec.currency
                })
            );
            cardId = spec.key === 'nubank-card' ? created.id : cardId;
            const items = dataset.transactions
                .filter((transaction) => transaction.accountKey === spec.key)
                .map((transaction) => ({
                    externalId: `pluggy:${transaction.key}`,
                    date: transaction.date,
                    amountMinor: transaction.amountMinor,
                    currency: 'BRL',
                    description: transaction.description
                }));
            await harness.inCompany(owner.company.id, async () => ingestion.ingest({ accountId: created.id, source: 'pluggy', items }));
        }
        return cardId;
    }

    it('exige sessão', async () => {
        expect((await send(null, '/spending/imports/preview', Buffer.from('x'))).status).toBe(401);
        expect((await send(null, '/spending/imports', Buffer.from('x'))).status).toBe(401);
        expect((await fetch(`${origin}/spending/imports`)).status).toBe(401);
    });

    it('a prévia não grava nada, importa em conta nova, reimportar não cria linha e avisa', async () => {
        const owner: Account = await harness.signUp('basic');
        const file: Buffer = fixture('nubank-cartao-1.02.ofx');
        const before = [
            await count(owner, 'Transactions'),
            await count(owner, 'TransactionImports'),
            await count(owner, 'FinancialAccounts')
        ];

        const preview = await send(owner.token, '/spending/imports/preview', file);

        expect(preview.status).toBe(200);
        expect(preview.body).toMatchObject({ format: 'ofx', rows: 4, rejected: 0, alreadyImportedAt: null, suggestedAccountId: null });
        expect([
            await count(owner, 'Transactions'),
            await count(owner, 'TransactionImports'),
            await count(owner, 'FinancialAccounts')
        ]).toEqual(before);

        const first = await send(owner.token, '/spending/imports', file, {
            format: 'ofx',
            newAccountName: 'Nubank Cartão',
            newAccountKind: 'credit_card'
        });
        expect(first.status).toBe(201);
        expect(first.body).toMatchObject({
            rows: 4,
            inserted: 4,
            duplicates: 0,
            rejected: 0,
            status: 'completed',
            accountName: 'Nubank Cartão'
        });

        const again = await send(owner.token, '/spending/imports', file, { format: 'ofx', accountId: String(first.body['accountId']) });
        expect(again.body).toMatchObject({ inserted: 0, duplicates: 4 });
        expect(await count(owner, 'Transactions')).toBe(4);

        const warned = await send(owner.token, '/spending/imports/preview', file);
        expect(warned.body['alreadyImportedAt']).not.toBeNull();
        expect(warned.body['suggestedAccountId']).toBe(first.body['accountId']);

        const list = await harness.call<{ data: Array<Record<string, unknown>> }>(owner.token, 'GET', '/spending/imports');
        expect(list.body.data).toHaveLength(2);
        expect(list.body.data[0]).toMatchObject({ accountName: 'Nubank Cartão' });
    });

    it('importar na conta da Pluggy não duplica o que ela trouxe, e desfazer preserva as linhas dela', async () => {
        const owner: Account = await harness.signUp('pluggy');
        const cardId: string = await seedCanonical(owner);
        const pluggyRows: number = await count(owner, 'Transactions');
        const files = buildQaStatementFiles(TODAY);

        const result = await send(owner.token, '/spending/imports', files.ofx, { format: 'ofx', accountId: cardId });

        expect(result.status).toBe(201);
        expect(result.body).toMatchObject({ rows: 6, inserted: 4, duplicates: 2 });
        expect(await count(owner, 'Transactions')).toBe(pluggyRows + 4);

        const undone = await harness.call<{ removed: number }>(owner.token, 'DELETE', `/spending/imports/${String(result.body['id'])}`);
        expect(undone.body.removed).toBe(4);
        expect(await count(owner, 'Transactions')).toBe(pluggyRows);
    });

    it('CSV genérico: sem mapping a prévia lista colunas e o envio dá 422; com mapping grava 3 com a entrada positiva', async () => {
        const owner: Account = await harness.signUp('csv');
        const csv: Buffer = buildQaStatementFiles(TODAY).csv;

        const preview = await send(owner.token, '/spending/imports/preview', csv);
        expect(preview.body).toMatchObject({ format: 'csv_generic', columns: ['Data', 'Histórico', 'Valor'] });
        const missing = await send(owner.token, '/spending/imports', csv, {
            format: 'csv_generic',
            newAccountName: 'Geral',
            newAccountKind: 'checking'
        });
        expect(missing.status).toBe(422);
        expect(missing.body['type']).toBe('imports.mapping_required');

        const saved = await send(owner.token, '/spending/imports', csv, {
            format: 'csv_generic',
            mapping: MAPPING,
            newAccountName: 'Geral',
            newAccountKind: 'checking'
        });
        expect(saved.body).toMatchObject({ rows: 3, inserted: 3 });
        const amounts = await harness.pg.query<{ amountMinor: string }>(
            'SELECT "amountMinor" FROM "Transactions" WHERE "companyId" = $1 ORDER BY "amountMinor"',
            [owner.company.id]
        );
        expect(amounts.rows.map((row) => Number(row.amountMinor))).toEqual([-5230, -3500, 15000].sort((a, b) => a - b));
    });

    it('limites: 5 MB + 1, 10.001 linhas e moeda diferente', async () => {
        const owner: Account = await harness.signUp('limits');
        const big: Buffer = Buffer.alloc(5 * 1024 * 1024 + 1, 0x61);
        expect((await send(owner.token, '/spending/imports/preview', big)).status).toBe(413);

        const rows: string = Array.from({ length: 10_001 }, () => '01/09/2026;x;-1,00').join('\n');
        const many: Reply = await send(owner.token, '/spending/imports/preview', Buffer.from(`Data;H;V\n${rows}`), { mapping: MAPPING });
        expect(many.status).toBe(422);
        expect(many.body['type']).toBe('imports.too_many_rows');

        const created = await send(owner.token, '/spending/imports', fixture('nubank-cartao-1.02.ofx'), {
            format: 'ofx',
            newAccountName: 'BRL',
            newAccountKind: 'other'
        });
        const usd: Buffer = Buffer.from(
            fixture('nubank-cartao-1.02.ofx').toString('latin1').replace('<CURDEF>BRL', '<CURDEF>USD'),
            'latin1'
        );
        const mismatch = await send(owner.token, '/spending/imports', usd, { format: 'ofx', accountId: String(created.body['accountId']) });
        expect(mismatch.status).toBe(422);
        expect(mismatch.body['type']).toBe('imports.currency_mismatch');
    });

    it('isolamento entre empresas', async () => {
        const a: Account = await harness.signUp('iso-a');
        const b: Account = await harness.signUp('iso-b');
        const file: Buffer = fixture('bb-conta-2.ofx');
        const mine = await send(a.token, '/spending/imports', file, { format: 'ofx', newAccountName: 'BB', newAccountKind: 'checking' });

        const foreign = await send(b.token, '/spending/imports', file, { format: 'ofx', accountId: String(mine.body['accountId']) });
        const list = await harness.call<{ data: unknown[] }>(b.token, 'GET', '/spending/imports');
        const undo = await harness.call<{ type: string }>(b.token, 'DELETE', `/spending/imports/${String(mine.body['id'])}`);
        const preview = await send(b.token, '/spending/imports/preview', file);

        expect(foreign.status).toBe(404);
        expect(list.body.data).toEqual([]);
        expect(undo.status).toBe(404);
        expect(preview.body['alreadyImportedAt']).toBeNull();
    });

    it('a 21ª importação na hora é 429', async () => {
        const owner: Account = await harness.signUp('rate');
        const file: Buffer = fixture('nubank-conta.csv');
        const first = await send(owner.token, '/spending/imports', file, {
            format: 'csv_nubank_account',
            newAccountName: 'N',
            newAccountKind: 'checking'
        });
        const accountId: string = String(first.body['accountId']);
        const statuses: number[] = [];
        for (let index = 0; index < 20; index += 1) {
            statuses.push((await send(owner.token, '/spending/imports', file, { format: 'csv_nubank_account', accountId })).status);
        }
        expect(statuses.slice(0, 19)).toEqual(Array(19).fill(201));
        expect(statuses[19]).toBe(429);
    });

    it('sem escolher conta: identifica ou cria, não duplica no reenvio nem entre OFX e CSV (nos dois sentidos)', async () => {
        const owner: Account = await harness.signUp('auto_cross');
        const ofx: Buffer = cardOfx([
            { date: '20260909', amount: '-32.50', id: 'F1', memo: 'Uber *Trip' },
            { date: '20260910', amount: '-34.90', id: 'F2', memo: 'Spotify' },
            { date: '20260915', amount: '-18.00', id: 'F3', memo: 'Padaria Estrela' }
        ]);
        const csv: Buffer = cardCsv([
            { date: '2026-09-09', title: 'Uber', amount: '32.50' },
            { date: '2026-09-11', title: 'Spotify', amount: '34.90' },
            { date: '2026-09-15', title: 'Padaria Estrela', amount: '18.00' }
        ]);

        const first: Reply = await send(owner.token, '/spending/imports', ofx);
        expect(first.status).toBe(201);
        expect(first.body).toMatchObject({ inserted: 3, duplicates: 0, accountName: 'Nubank', similar: [] });
        expect(await count(owner, 'FinancialAccounts')).toBe(1);

        const sameAgain: Reply = await send(owner.token, '/spending/imports', ofx);
        expect(sameAgain.status).toBe(201);
        expect(sameAgain.body).toMatchObject({ accountId: first.body['accountId'], inserted: 0, duplicates: 3, similar: [] });
        expect(await count(owner, 'FinancialAccounts')).toBe(1);

        const csvAfter: Reply = await send(owner.token, '/spending/imports', csv, {}, 'fatura.csv');
        expect(csvAfter.status).toBe(201);
        expect(csvAfter.body).toMatchObject({ accountId: first.body['accountId'], inserted: 0, duplicates: 3, similar: [] });
        expect(await count(owner, 'Transactions')).toBe(3);

        const reverse: Account = await harness.signUp('csv_then_ofx');
        const firstCsv: Reply = await send(reverse.token, '/spending/imports', csv, {}, 'fatura.csv');
        expect(firstCsv.status).toBe(201);
        expect(firstCsv.body).toMatchObject({ inserted: 3, duplicates: 0, accountName: 'Nubank' });
        const ofxAfter: Reply = await send(reverse.token, '/spending/imports', ofx);
        expect(ofxAfter.status).toBe(201);
        expect(ofxAfter.body).toMatchObject({ accountId: firstCsv.body['accountId'], inserted: 0, duplicates: 3, similar: [] });
        expect(await count(reverse, 'FinancialAccounts')).toBe(1);
        expect(await count(reverse, 'Transactions')).toBe(3);
        const savedAccount = await harness.pg.query<{ numberLast4: string | null }>(
            'SELECT "numberLast4" FROM "FinancialAccounts" WHERE "id" = $1',
            [firstCsv.body['accountId']]
        );
        expect(savedAccount.rows[0]?.numberLast4).toBe('4321');

        const unknownBank: Account = await harness.signUp('generic_csv_then_ofx');
        const genericCsv: Buffer = Buffer.from(
            'Data;Histórico;Valor\n09/09/2026;Uber;-32,50\n11/09/2026;Spotify;-34,90\n15/09/2026;Padaria Estrela;-18,00',
            'utf-8'
        );
        const firstGeneric: Reply = await send(unknownBank.token, '/spending/imports', genericCsv, { mapping: MAPPING }, 'extrato.csv');
        expect(firstGeneric.status).toBe(201);
        expect(firstGeneric.body).toMatchObject({ inserted: 3, duplicates: 0 });
        const ofxAsked: Reply = await send(unknownBank.token, '/spending/imports', ofx);
        expect(ofxAsked.status).toBe(422);
        expect(ofxAsked.body['type']).toBe('imports.account_selection_required');
        expect(await count(unknownBank, 'FinancialAccounts')).toBe(1);
        const confirmed: Reply = await send(unknownBank.token, '/spending/imports', ofx, {
            accountId: String(firstGeneric.body['accountId'])
        });
        expect(confirmed.status).toBe(201);
        expect(confirmed.body).toMatchObject({ accountId: firstGeneric.body['accountId'], inserted: 0, duplicates: 3, similar: [] });
        expect(await count(unknownBank, 'Transactions')).toBe(3);
    });

    it('OFX com um café seguido de OFX com dois cafés e FITIDs novos resulta em dois lançamentos', async () => {
        const owner: Account = await harness.signUp('ofx_new_fitids');
        const first: Reply = await send(
            owner.token,
            '/spending/imports',
            cardOfx([{ date: '20260910', amount: '-15.00', id: 'F1', memo: 'Cafe Central' }])
        );
        const second: Reply = await send(
            owner.token,
            '/spending/imports',
            cardOfx([
                { date: '20260910', amount: '-15.00', id: 'F2', memo: 'Cafe Central' },
                { date: '20260910', amount: '-15.00', id: 'F3', memo: 'Cafe Central' }
            ])
        );

        expect(first.body).toMatchObject({ inserted: 1, duplicates: 0, similar: [] });
        expect(second.body).toMatchObject({ inserted: 1, duplicates: 1, similar: [] });
        expect(await count(owner, 'Transactions')).toBe(2);
    });

    it('dois cafés iguais no mesmo dia ficam em 2 lançamentos após qualquer reenvio, com 1 ou 2 cafés no segundo arquivo', async () => {
        const twoFirst: Account = await harness.signUp('two_coffees');
        const ofxTwo: Buffer = cardOfx([
            { date: '20260910', amount: '-15.00', id: 'C1', memo: 'Cafe Central' },
            { date: '20260910', amount: '-15.00', id: 'C2', memo: 'Cafe Central' }
        ]);
        const csvTwo: Buffer = cardCsv([
            { date: '2026-09-10', title: 'Cafe Central', amount: '15.00' },
            { date: '2026-09-10', title: 'Cafe Central', amount: '15.00' }
        ]);
        const csvOne: Buffer = cardCsv([{ date: '2026-09-10', title: 'Cafe Central', amount: '15.00' }]);

        expect((await send(twoFirst.token, '/spending/imports', ofxTwo)).body).toMatchObject({ inserted: 2, duplicates: 0 });
        expect((await send(twoFirst.token, '/spending/imports', ofxTwo)).body).toMatchObject({ inserted: 0, duplicates: 2 });
        expect((await send(twoFirst.token, '/spending/imports', csvTwo, {}, 'c2.csv')).body).toMatchObject({ inserted: 0, duplicates: 2 });
        expect((await send(twoFirst.token, '/spending/imports', csvOne, {}, 'c1.csv')).body).toMatchObject({ inserted: 0, duplicates: 1 });
        expect(await count(twoFirst, 'Transactions')).toBe(2);

        const oneFirst: Account = await harness.signUp('one_then_two');
        const ofxOne: Buffer = cardOfx([{ date: '20260910', amount: '-15.00', id: 'C1', memo: 'Cafe Central' }]);

        expect((await send(oneFirst.token, '/spending/imports', ofxOne)).body).toMatchObject({ inserted: 1, duplicates: 0 });
        expect((await send(oneFirst.token, '/spending/imports', csvTwo, {}, 'c2.csv')).body).toMatchObject({ inserted: 1, duplicates: 1 });
        expect((await send(oneFirst.token, '/spending/imports', csvTwo, {}, 'c2.csv')).body).toMatchObject({ inserted: 0, duplicates: 2 });
        expect((await send(oneFirst.token, '/spending/imports', ofxOne)).body).toMatchObject({ inserted: 0, duplicates: 1 });
        expect(await count(oneFirst, 'Transactions')).toBe(2);
    });

    it('sobreposição parcial mantém as pontas e lançamento ambíguo volta em similar sem ser descartado', async () => {
        const owner: Account = await harness.signUp('overlap_similar');
        const ofx: Buffer = cardOfx([
            { date: '20260911', amount: '-15.00', id: 'O1', memo: 'Cafe Central' },
            { date: '20260912', amount: '-15.00', id: 'O2', memo: 'Cafe Central' },
            { date: '20260915', amount: '-50.00', id: 'O3', memo: 'Uber *Trip' }
        ]);
        const csv: Buffer = cardCsv([
            { date: '2026-09-10', title: 'Cafe Central', amount: '15.00' },
            { date: '2026-09-11', title: 'Cafe Central', amount: '15.00' },
            { date: '2026-09-15', title: 'Farmacia Sao Paulo', amount: '50.00' }
        ]);

        expect((await send(owner.token, '/spending/imports', ofx)).body).toMatchObject({ inserted: 3, duplicates: 0, similar: [] });
        const second: Reply = await send(owner.token, '/spending/imports', csv, {}, 'parcial.csv');
        expect(second.status).toBe(201);
        expect(second.body).toMatchObject({ inserted: 2, duplicates: 1 });
        const similar = second.body['similar'] as Record<string, unknown>[];
        expect(similar).toHaveLength(1);
        expect(similar[0]).toMatchObject({
            date: '2026-09-15',
            amountMinor: -5000,
            description: 'Farmacia Sao Paulo',
            existingDescription: 'Uber *Trip'
        });
        expect(await count(owner, 'Transactions')).toBe(5);
        expect((await send(owner.token, '/spending/imports', csv, {}, 'parcial.csv')).body).toMatchObject({
            inserted: 0,
            duplicates: 3,
            similar: []
        });
    });

    it('arquivo sem identificação de conta e com mais de uma conta possível pede escolha em vez de adivinhar', async () => {
        const owner: Account = await harness.signUp('ambiguous_acc');
        const itau: Reply = await send(owner.token, '/spending/imports', fixture('itau-conta-1.02.ofx'));
        const nubank: Reply = await send(owner.token, '/spending/imports', fixture('nubank-cartao-1.02.ofx'));
        expect([itau.status, nubank.status]).toEqual([201, 201]);

        const asked: Reply = await send(
            owner.token,
            '/spending/imports',
            fixture('generico-ponto-virgula.csv'),
            { mapping: MAPPING },
            'generico.csv'
        );
        expect(asked.status).toBe(422);
        expect(asked.body['type']).toBe('imports.account_selection_required');
        const candidates = (asked.body['meta'] as { candidates: { id: string }[] }).candidates;
        expect(candidates.map((candidate) => candidate.id).sort()).toEqual(
            [String(itau.body['accountId']), String(nubank.body['accountId'])].sort()
        );
        expect(await count(owner, 'FinancialAccounts')).toBe(2);
        expect(await count(owner, 'TransactionImports')).toBe(2);

        const chosen: Reply = await send(
            owner.token,
            '/spending/imports',
            fixture('generico-ponto-virgula.csv'),
            { mapping: MAPPING, accountId: String(nubank.body['accountId']) },
            'generico.csv'
        );
        expect(chosen.status).toBe(201);
        expect(chosen.body).toMatchObject({ accountId: nubank.body['accountId'], inserted: 4, duplicates: 0 });
    });

    it('tipo do extrato vale em todos os caminhos: fatura não entra em conta corrente, CSV Nubank não cai no Itaú e conta other pede escolha', async () => {
        const owner: Account = await harness.signUp('kind_paths');
        const itauConta: Reply = await send(owner.token, '/spending/imports', fixture('itau-conta-1.02.ofx'));
        const nuFatura: Reply = await send(owner.token, '/spending/imports', fixture('nubank-cartao.csv'), {}, 'f.csv');
        const nuConta: Reply = await send(owner.token, '/spending/imports', fixture('nubank-conta.csv'), {}, 'c.csv');

        expect(nuFatura.status).toBe(201);
        expect(nuFatura.body['accountId']).not.toBe(itauConta.body['accountId']);
        expect(nuConta.status).toBe(201);
        expect(nuConta.body['accountId']).not.toBe(itauConta.body['accountId']);
        expect(nuConta.body['accountId']).not.toBe(nuFatura.body['accountId']);

        const sameLast4Owner: Account = await harness.signUp('same_last4_kinds');
        const cc: Reply = await send(
            sameLast4Owner.token,
            '/spending/imports',
            checkingOfx([{ date: '20260909', amount: '-32.50', id: 'CC1', memo: 'Uber' }], '4321', '260')
        );
        const card: Reply = await send(
            sameLast4Owner.token,
            '/spending/imports',
            cardOfx([{ date: '20260909', amount: '-32.50', id: 'CR1', memo: 'Uber' }], '4321')
        );
        expect([cc.status, card.status]).toEqual([201, 201]);
        expect(card.body['accountId']).not.toBe(cc.body['accountId']);
        expect(await count(sameLast4Owner, 'Transactions')).toBe(2);

        const otherOwner: Account = await harness.signUp('other_kind_asks');
        const createdOther: Reply = await send(
            otherOwner.token,
            '/spending/imports',
            cardOfx([{ date: '20260909', amount: '-32.50', id: 'O1', memo: 'Uber' }], '4321'),
            { newAccountName: 'Nubank Genérica', newAccountKind: 'other' }
        );
        expect(createdOther.status).toBe(201);
        const asked: Reply = await send(
            otherOwner.token,
            '/spending/imports',
            cardOfx([{ date: '20260910', amount: '-15.00', id: 'O2', memo: 'Cafe' }], '4321')
        );
        expect(asked.status).toBe(422);
        expect(asked.body['type']).toBe('imports.account_selection_required');
        const candidates = (asked.body['meta'] as { candidates: { id: string }[] }).candidates;
        expect(candidates.map((candidate) => candidate.id)).toEqual([String(createdOther.body['accountId'])]);
    });

    it('linha avulsa antiga não faz o café de 01/01 sumir', async () => {
        const owner: Account = await harness.signUp('stray_old_row');
        const cafe = { title: 'PADARIA CENTRAL', amount: '15.00' };
        await send(owner.token, '/spending/imports', cardCsv([{ date: '2026-12-31', ...cafe }]), {}, 'dez.csv');
        const parcela = { date: '2026-11-15', title: 'LOJA SUL - Parcela 3/6', amount: '120.00' };
        const january: Reply = await send(
            owner.token,
            '/spending/imports',
            cardCsv([parcela, { date: '2027-01-01', ...cafe }]),
            {},
            'jan.csv'
        );

        expect(january.status).toBe(201);
        expect(january.body).toMatchObject({ inserted: 2, duplicates: 0 });
        expect(january.body['similar']).toEqual([
            expect.objectContaining({ date: '2027-01-01', existingDate: '2026-12-31', amountMinor: -1500 })
        ]);
        expect(await count(owner, 'Transactions')).toBe(3);
    });

    it('divisa de bloco de 500 linhas não perde compra cujo par exato está no bloco seguinte', async () => {
        const owner: Account = await harness.signUp('chunk_boundary');
        const cafe = { amount: '-15.00', memo: 'PADARIA CENTRAL' };
        const jan1: OfxEntry = { date: '20270101', id: 'j1', ...cafe };
        const outras: OfxEntry[] = Array.from({ length: 499 }, (_, index: number) => ({
            date: '20261215',
            amount: `-${String(100 + index)}.37`,
            id: `a${String(index)}`,
            memo: `ITEM ${String(index)}`
        }));

        await send(owner.token, '/spending/imports', cardOfx([jan1]));
        const second: Reply = await send(
            owner.token,
            '/spending/imports',
            cardOfx([...outras, { date: '20261231', id: 'd31', ...cafe }, jan1])
        );

        expect(second.status).toBe(201);
        expect(second.body).toMatchObject({ inserted: 500, duplicates: 1, similar: [] });
        expect(await count(owner, 'Transactions')).toBe(501);
    });

    it('dois primeiros envios simultâneos do mesmo banco criam uma única conta e não duplicam lançamentos', async () => {
        const owner: Account = await harness.signUp('concurrent_first');
        const file: Buffer = cardOfx([
            { date: '20260909', amount: '-32.50', id: 'C1', memo: 'Uber *Trip' },
            { date: '20260910', amount: '-15.00', id: 'C2', memo: 'Cafe Central' }
        ]);

        const [left, right] = await Promise.all([
            send(owner.token, '/spending/imports', file),
            send(owner.token, '/spending/imports', file)
        ]);

        expect([left.status, right.status]).toEqual([201, 201]);
        expect(left.body['accountId']).toBe(right.body['accountId']);
        expect(Number(left.body['inserted']) + Number(right.body['inserted'])).toBe(2);
        expect(await count(owner, 'FinancialAccounts')).toBe(1);
        expect(await count(owner, 'Transactions')).toBe(2);
    });

    it('dois extratos de meses seguidos (dezembro e janeiro) em OFX e em CSV preservam o café de 31/12 e o de 01/01 e sinalizam em similar', async () => {
        const ofxOwner: Account = await harness.signUp('months_ofx');
        const decOfx: Buffer = cardOfx([
            { date: '20261210', amount: '-45.00', id: 'D1', memo: 'MERCADO' },
            { date: '20261231', amount: '-15.00', id: 'D2', memo: 'PADARIA CENTRAL' }
        ]);
        const janOfx: Buffer = cardOfx([
            { date: '20270101', amount: '-15.00', id: 'J1', memo: 'PADARIA CENTRAL' },
            { date: '20270120', amount: '-80.00', id: 'J2', memo: 'FARMACIA' }
        ]);

        expect((await send(ofxOwner.token, '/spending/imports', decOfx)).body).toMatchObject({ inserted: 2, duplicates: 0, similar: [] });
        const janOfxReply: Reply = await send(ofxOwner.token, '/spending/imports', janOfx);
        expect(janOfxReply.status).toBe(201);
        expect(janOfxReply.body).toMatchObject({ inserted: 2, duplicates: 0 });
        expect(janOfxReply.body['similar']).toEqual([
            expect.objectContaining({
                date: '2027-01-01',
                existingDate: '2026-12-31',
                amountMinor: -1500,
                description: 'PADARIA CENTRAL',
                existingDescription: 'PADARIA CENTRAL'
            })
        ]);
        expect(await count(ofxOwner, 'Transactions')).toBe(4);

        const csvOwner: Account = await harness.signUp('months_csv');
        const decCsv: Buffer = cardCsv([
            { date: '2026-12-10', title: 'MERCADO', amount: '45.00' },
            { date: '2026-12-31', title: 'PADARIA CENTRAL', amount: '15.00' }
        ]);
        const janCsv: Buffer = cardCsv([
            { date: '2027-01-01', title: 'PADARIA CENTRAL', amount: '15.00' },
            { date: '2027-01-20', title: 'FARMACIA', amount: '80.00' }
        ]);

        expect((await send(csvOwner.token, '/spending/imports', decCsv, {}, 'dez.csv')).body).toMatchObject({
            inserted: 2,
            duplicates: 0,
            similar: []
        });
        const janCsvReply: Reply = await send(csvOwner.token, '/spending/imports', janCsv, {}, 'jan.csv');
        expect(janCsvReply.status).toBe(201);
        expect(janCsvReply.body).toMatchObject({ inserted: 2, duplicates: 0 });
        expect(janCsvReply.body['similar']).toEqual([
            expect.objectContaining({
                date: '2027-01-01',
                existingDate: '2026-12-31',
                amountMinor: -1500,
                description: 'PADARIA CENTRAL',
                existingDescription: 'PADARIA CENTRAL'
            })
        ]);
        expect(await count(csvOwner, 'Transactions')).toBe(4);
        expect((await send(csvOwner.token, '/spending/imports', janCsv, {}, 'jan.csv')).body).toMatchObject({
            inserted: 0,
            duplicates: 2,
            similar: []
        });
    });

    it('corrente e poupança são tipos diferentes: não casa em silêncio nem completa o final, pede escolha', async () => {
        const noLast4Owner: Account = await harness.signUp('checking_vs_savings_null');
        const createdChecking: Reply = await send(noLast4Owner.token, '/spending/imports', fixture('nubank-conta.csv'), {}, 'conta.csv');
        expect(createdChecking.status).toBe(201);

        const savingsAfterCsv: Reply = await send(
            noLast4Owner.token,
            '/spending/imports',
            savingsOfx([{ date: '20260909', amount: '-50.00', id: 'S1', memo: 'Resgate' }], '4321', '260')
        );
        expect(savingsAfterCsv.status).toBe(422);
        expect(savingsAfterCsv.body['type']).toBe('imports.account_selection_required');
        const saved = await harness.pg.query<{ numberLast4: string | null }>(
            'SELECT "numberLast4" FROM "FinancialAccounts" WHERE "id" = $1',
            [createdChecking.body['accountId']]
        );
        expect(saved.rows[0]?.numberLast4).toBeNull();
        expect(await count(noLast4Owner, 'FinancialAccounts')).toBe(1);

        const sameLast4Owner: Account = await harness.signUp('checking_vs_savings_same');
        const cc: Reply = await send(
            sameLast4Owner.token,
            '/spending/imports',
            checkingOfx([{ date: '20260909', amount: '-50.00', id: 'C1', memo: 'Padaria' }], '4321', '260')
        );
        expect(cc.status).toBe(201);
        const poup: Reply = await send(
            sameLast4Owner.token,
            '/spending/imports',
            savingsOfx([{ date: '20260910', amount: '-50.00', id: 'S2', memo: 'Padaria' }], '4321', '260')
        );
        expect(poup.status).toBe(422);
        expect(poup.body['type']).toBe('imports.account_selection_required');
    });

    it('final do número só é gravado na conta quando a importação termina bem', async () => {
        const owner: Account = await harness.signUp('last4_after_success');
        const first: Reply = await send(
            owner.token,
            '/spending/imports',
            cardCsv([{ date: '2026-12-09', title: 'Uber', amount: '32.50' }]),
            {},
            'fatura.csv'
        );
        expect(first.status).toBe(201);
        const accountId: string = String(first.body['accountId']);
        const ofx: Buffer = cardOfx([{ date: '20261209', amount: '-32.50', id: 'F1', memo: 'Uber' }], '4321');
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        const spy = vi.spyOn(ingestion, 'ingest').mockRejectedValueOnce(new Error('falha_simulada'));
        try {
            const failed: Reply = await send(owner.token, '/spending/imports', ofx);
            expect(failed.status).toBe(500);
        } finally {
            spy.mockRestore();
        }
        const afterFailure = await harness.pg.query<{ numberLast4: string | null }>(
            'SELECT "numberLast4" FROM "FinancialAccounts" WHERE "id" = $1',
            [accountId]
        );
        expect(afterFailure.rows[0]?.numberLast4).toBeNull();

        const succeeded: Reply = await send(owner.token, '/spending/imports', ofx);
        expect(succeeded.status).toBe(201);
        expect(succeeded.body).toMatchObject({ accountId, inserted: 0, duplicates: 1, similar: [] });
        const afterSuccess = await harness.pg.query<{ numberLast4: string | null }>(
            'SELECT "numberLast4" FROM "FinancialAccounts" WHERE "id" = $1',
            [accountId]
        );
        expect(afterSuccess.rows[0]?.numberLast4).toBe('4321');
    });

    it('dois cartões enviados juntos ficam em contas separadas', async () => {
        const owner: Account = await harness.signUp('dois_cartoes');
        await send(owner.token, '/spending/imports', cardCsv([{ date: '2026-11-09', title: 'Uber', amount: '12.50' }]), {}, 'a');
        const cartao = (id: string, last4: string, valor: string): Buffer =>
            cardOfx(
                [
                    { date: '20261209', amount: '-32.50', id: `${id}1`, memo: 'Uber' },
                    { date: '20261210', amount: valor, id: `${id}2`, memo: 'Mercado' }
                ],
                last4
            );
        const [first, second]: Reply[] = await Promise.all([
            send(owner.token, '/spending/imports', cartao('F', '4321', '-50.00')),
            send(owner.token, '/spending/imports', cartao('G', '8765', '-70.00'))
        ]);
        expect([first?.status, second?.status]).toEqual([201, 201]);
        expect(first?.body['accountId']).not.toBe(second?.body['accountId']);
        expect([await count(owner, 'FinancialAccounts'), await count(owner, 'Transactions')]).toEqual([2, 5]);
    });

    it('final reservado permanece quando outro envio usa a conta antes de o primeiro falhar', async () => {
        const owner: Account = await harness.signUp('last4_kept_on_concurrent_use');
        const created: Reply = await send(
            owner.token,
            '/spending/imports',
            cardCsv([{ date: '2026-11-09', title: 'Uber', amount: '12.50' }]),
            {},
            'fatura.csv'
        );
        expect(created.status).toBe(201);
        const accountId: string = String(created.body['accountId']);
        const firstOfx: Buffer = cardOfx([{ date: '20261209', amount: '-32.50', id: 'C1', memo: 'Uber' }], '4321');
        const secondOfx: Buffer = cardOfx([{ date: '20261210', amount: '-50.00', id: 'C2', memo: 'Mercado' }], '4321');
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        let secondReply: Reply | undefined;
        const spy = vi.spyOn(ingestion, 'ingest').mockImplementationOnce(async () => {
            secondReply = await send(owner.token, '/spending/imports', secondOfx);
            throw new Error('falha_apos_uso_concorrente');
        });
        try {
            const firstReply: Reply = await send(owner.token, '/spending/imports', firstOfx);
            expect(firstReply.status).toBe(500);
        } finally {
            spy.mockRestore();
        }
        expect(secondReply?.status).toBe(201);
        expect(secondReply?.body).toMatchObject({ accountId, inserted: 1, duplicates: 0 });
        const saved = await harness.pg.query<{ numberLast4: string | null }>(
            'SELECT "numberLast4" FROM "FinancialAccounts" WHERE "id" = $1',
            [accountId]
        );
        expect(saved.rows[0]?.numberLast4).toBe('4321');
        expect(await count(owner, 'FinancialAccounts')).toBe(1);
        expect(await count(owner, 'Transactions')).toBe(2);
    });

    it('conta nova com extrato de outro envio não some quando o primeiro falha', async () => {
        const owner: Account = await harness.signUp('conta_nova_compartilhada');
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        let second: Reply | undefined;
        const spy = vi.spyOn(ingestion, 'ingest').mockImplementationOnce(async () => {
            second = await send(
                owner.token,
                '/spending/imports',
                cardOfx([{ date: '20261210', amount: '-50.00', id: 'N2', memo: 'Mercado' }])
            );
            throw new Error('falha');
        });
        try {
            const first: Reply = await send(
                owner.token,
                '/spending/imports',
                cardOfx([{ date: '20261209', amount: '-32.50', id: 'N1', memo: 'Uber' }])
            );
            expect(first.status).toBe(500);
        } finally {
            spy.mockRestore();
        }
        expect([second?.status, await count(owner, 'FinancialAccounts'), await count(owner, 'Transactions')]).toEqual([201, 1, 1]);
    });

    it('conta nova sem outro uso continua sendo apagada quando a importação falha', async () => {
        const owner: Account = await harness.signUp('conta_nova_falha_isolada');
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        const spy = vi.spyOn(ingestion, 'ingest').mockRejectedValueOnce(new Error('falha_isolada'));
        try {
            const failed: Reply = await send(
                owner.token,
                '/spending/imports',
                cardOfx([{ date: '20261209', amount: '-32.50', id: 'N1', memo: 'Uber' }])
            );
            expect(failed.status).toBe(500);
        } finally {
            spy.mockRestore();
        }
        expect([await count(owner, 'FinancialAccounts'), await count(owner, 'Transactions')]).toEqual([0, 0]);
    });

    it('OFX real do Nubank (NU PAGAMENTOS S.A. + FID 260) e CSV da mesma fatura ficam em uma conta só nas duas ordens e casam conta legada', async () => {
        const ofx: Buffer = cardOfx([{ date: '20261209', amount: '-32.50', id: 'F1', memo: 'Uber' }], '4321');
        const csv: Buffer = cardCsv([{ date: '2026-12-09', title: 'Uber', amount: '32.50' }]);
        for (const [nome, primeiro, segundo] of [
            ['ida', ofx, csv],
            ['volta', csv, ofx]
        ] as const) {
            const owner: Account = await harness.signUp(`nu_${nome}`);
            const r1: Reply = await send(owner.token, '/spending/imports', primeiro, {}, 'a');
            const r2: Reply = await send(owner.token, '/spending/imports', segundo, {}, 'b');
            expect([nome, r1.status, r2.status, r2.body['accountId'] === r1.body['accountId']]).toEqual([nome, 201, 201, true]);
            expect([nome, await count(owner, 'FinancialAccounts'), await count(owner, 'Transactions')]).toEqual([nome, 1, 1]);
        }

        const legacyOwner: Account = await harness.signUp('nu_legacy_org');
        const createdLegacy: Reply = await send(
            legacyOwner.token,
            '/spending/imports',
            ofx,
            { newAccountName: 'Cartão Nu', newAccountKind: 'credit_card', newAccountInstitution: 'NU PAGAMENTOS S.A.' },
            'legado.ofx'
        );
        expect(createdLegacy.status).toBe(201);
        const csvOnLegacy: Reply = await send(legacyOwner.token, '/spending/imports', csv, {}, 'fatura.csv');
        expect(csvOnLegacy.status).toBe(201);
        expect(csvOnLegacy.body).toMatchObject({ accountId: createdLegacy.body['accountId'], inserted: 0, duplicates: 1, similar: [] });
        expect(await count(legacyOwner, 'FinancialAccounts')).toBe(1);
        expect(await count(legacyOwner, 'Transactions')).toBe(1);
    });
});

import { Kysely, PostgresDialect } from 'kysely';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { down, up } from '../../migrations/20261231080000_allow-bank-connection-source-and-malvo-provider';
import { down as downSyncRuns, up as upSyncRuns } from '../../migrations/20261231100000_allow-webhook-trigger-on-bank-sync-runs';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';

interface TransactionSnapshot {
    readonly id: string;
    readonly source: string;
    readonly externalId: string;
    readonly amountMinor: string;
    readonly description: string;
    readonly updatedAt: Date;
}

interface ConnectionSnapshot {
    readonly id: string;
    readonly provider: string;
    readonly externalItemId: string;
    readonly status: string;
    readonly updatedAt: Date;
}

describe('bank connection source and malvo provider migration', () => {
    let isolated: IsolatedDatabase;
    let pg: Client;
    let db: Kysely<unknown>;
    let companyId: string;
    let accountId: string;

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('bank_connection_checks');
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
        db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: isolated.url }) }) });
        companyId = crypto.randomUUID();
        accountId = crypto.randomUUID();
        await pg.query('INSERT INTO "Companies" ("id", "name") VALUES ($1, $2)', [companyId, 'Migração']);
        await pg.query('INSERT INTO "FinancialAccounts" ("id", "companyId", "kind", "name", "currency") VALUES ($1, $2, $3, $4, $5)', [
            accountId,
            companyId,
            'checking',
            'Conta',
            'BRL'
        ]);
    });

    afterAll(async () => {
        await db.destroy();
        await pg.end();
        await isolated.drop();
    });

    async function apply(): Promise<void> {
        await db.transaction().execute((trx) => up(trx));
    }

    async function revert(): Promise<void> {
        await db.transaction().execute((trx) => down(trx));
    }

    async function insertTransaction(source: string, externalId: string): Promise<string> {
        const id = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "Transactions"
               ("id", "companyId", "accountId", "source", "externalId", "date", "amountMinor", "currency",
                "description", "normalizedDescription", "categorySource")
             VALUES ($1, $2, $3, $4, $5, '2026-09-10', -1000, 'BRL', 'Compra', 'COMPRA', 'none')`,
            [id, companyId, accountId, source, externalId]
        );
        return id;
    }

    async function insertConnection(provider: string, externalItemId: string): Promise<string> {
        const id = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "BankConnections" ("id", "companyId", "provider", "externalItemId", "status")
             VALUES ($1, $2, $3, $4, 'active')`,
            [id, companyId, provider, externalItemId]
        );
        return id;
    }

    async function transactionSnapshot(id: string): Promise<TransactionSnapshot | undefined> {
        const result = await pg.query<TransactionSnapshot>(
            `SELECT "id", "source", "externalId", "amountMinor", "description", "updatedAt"
               FROM "Transactions" WHERE "id" = $1`,
            [id]
        );
        return result.rows[0];
    }

    async function connectionSnapshot(id: string): Promise<ConnectionSnapshot | undefined> {
        const result = await pg.query<ConnectionSnapshot>(
            `SELECT "id", "provider", "externalItemId", "status", "updatedAt"
               FROM "BankConnections" WHERE "id" = $1`,
            [id]
        );
        return result.rows[0];
    }

    it('aceita bank_connection em Transactions e malvo em BankConnections sem alterar linhas existentes', async () => {
        const legacyTx = await insertTransaction('pluggy', 'pluggy:legacy-1');
        const legacyConn = await insertConnection('pluggy', 'item-legacy-1');
        const newTx = await insertTransaction('bank_connection', 'malvo:new-1');
        const newConn = await insertConnection('malvo', 'item-malvo-1');

        try {
            const txRows = await pg.query<{ id: string; source: string }>(
                'SELECT "id", "source" FROM "Transactions" WHERE "id" IN ($1, $2) ORDER BY "source"',
                [legacyTx, newTx]
            );
            const connRows = await pg.query<{ id: string; provider: string }>(
                'SELECT "id", "provider" FROM "BankConnections" WHERE "id" IN ($1, $2) ORDER BY "provider"',
                [legacyConn, newConn]
            );

            expect(txRows.rows).toEqual([
                { id: newTx, source: 'bank_connection' },
                { id: legacyTx, source: 'pluggy' }
            ]);
            expect(connRows.rows).toEqual([
                { id: newConn, provider: 'malvo' },
                { id: legacyConn, provider: 'pluggy' }
            ]);
        } finally {
            await pg.query('DELETE FROM "Transactions" WHERE "id" IN ($1, $2)', [legacyTx, newTx]);
            await pg.query('DELETE FROM "BankConnections" WHERE "id" IN ($1, $2)', [legacyConn, newConn]);
        }
    });

    it('aborta o down se existir transacao com source = bank_connection', async () => {
        const txId = await insertTransaction('bank_connection', 'malvo:abort-tx');

        try {
            await expect(revert()).rejects.toThrow(/bank_connection/);
            const row = await pg.query<{ source: string }>('SELECT "source" FROM "Transactions" WHERE "id" = $1', [txId]);
            expect(row.rows[0]?.source).toBe('bank_connection');
        } finally {
            await pg.query('DELETE FROM "Transactions" WHERE "id" = $1', [txId]);
        }
    });

    it('aborta o down se existir conexao com provider = malvo', async () => {
        const connId = await insertConnection('malvo', 'item-abort-conn');

        try {
            await expect(revert()).rejects.toThrow(/malvo/);
            const row = await pg.query<{ provider: string }>('SELECT "provider" FROM "BankConnections" WHERE "id" = $1', [connId]);
            expect(row.rows[0]?.provider).toBe('malvo');
        } finally {
            await pg.query('DELETE FROM "BankConnections" WHERE "id" = $1', [connId]);
        }
    });

    it('reverte e reaplica os checks com linhas antigas proprias, preservando os dados antes e depois do up', async () => {
        await revert();
        const createdTx: string[] = [];
        const createdConn: string[] = [];

        try {
            await expect(insertTransaction('bank_connection', 'malvo:rejected')).rejects.toThrow();
            await expect(insertConnection('malvo', 'item-rejected')).rejects.toThrow();

            const legacyTx = await insertTransaction('pluggy', 'pluggy:own-legacy');
            const legacyConn = await insertConnection('pluggy', 'item-own-legacy');
            createdTx.push(legacyTx);
            createdConn.push(legacyConn);
            const txBefore = await transactionSnapshot(legacyTx);
            const connBefore = await connectionSnapshot(legacyConn);

            await apply();

            expect(await transactionSnapshot(legacyTx)).toEqual(txBefore);
            expect(await connectionSnapshot(legacyConn)).toEqual(connBefore);
            const afterUpTx = await insertTransaction('bank_connection', 'malvo:after-up');
            const afterUpConn = await insertConnection('malvo', 'item-after-up');
            createdTx.push(afterUpTx);
            createdConn.push(afterUpConn);
            expect((await transactionSnapshot(afterUpTx))?.source).toBe('bank_connection');
            expect((await connectionSnapshot(afterUpConn))?.provider).toBe('malvo');
        } finally {
            await pg.query('DELETE FROM "Transactions" WHERE "id" = ANY($1::uuid[])', [createdTx]);
            await pg.query('DELETE FROM "BankConnections" WHERE "id" = ANY($1::uuid[])', [createdConn]);
        }
    });

    async function untilMigrationRetries(): Promise<void> {
        await expect
            .poll(
                async () =>
                    (await pg.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'`))
                        .rowCount,
                { timeout: 5_000, interval: 10 }
            )
            .toBeGreaterThan(0);
    }

    const READ_CONNECTIONS = 'SELECT 1 FROM "BankConnections" LIMIT 1';
    const READ_TRANSACTIONS = 'SELECT 1 FROM "Transactions" LIMIT 1';
    const WRITE_CONNECTIONS = 'UPDATE "BankConnections" SET "status" = "status" WHERE false';
    const WRITE_TRANSACTIONS = 'UPDATE "Transactions" SET "description" = "description" WHERE false';
    const WRITE_SYNC_RUNS = 'UPDATE "BankSyncRuns" SET "status" = "status" WHERE false';

    it.each([
        ['desconexão que apaga o histórico', WRITE_CONNECTIONS, WRITE_TRANSACTIONS],
        ['importação que lê e depois grava', READ_TRANSACTIONS, WRITE_TRANSACTIONS],
        ['exportação do admin', READ_TRANSACTIONS, READ_CONNECTIONS],
        ['exclusão de conta', WRITE_TRANSACTIONS, WRITE_CONNECTIONS],
        ['sincronização que grava BankSyncRuns e atualiza conexão', WRITE_SYNC_RUNS, WRITE_CONNECTIONS],
        ['sincronização que grava BankSyncRuns e grava transações', WRITE_SYNC_RUNS, WRITE_TRANSACTIONS]
    ])('ida e volta esperam a %s, sem espera cruzada', async (_flow, first, second) => {
        const app = new Client({ connectionString: isolated.url });
        await app.connect();
        try {
            for (const migrate of [revert, apply]) {
                await app.query('BEGIN');
                await app.query(first);
                const settled = Promise.allSettled([migrate()]);
                await untilMigrationRetries();
                await app.query(second);
                await app.query('COMMIT');
                expect((await settled)[0].status).toBe('fulfilled');
            }
        } finally {
            await app.end();
        }
    });

    it('primeira e terceira migrações juntas na mesma transação esperam BankSyncRuns via NOWAIT sem segurar Transactions nem BankConnections', async () => {
        await db.transaction().execute(async (trx) => {
            await downSyncRuns(trx);
            await down(trx);
        });
        const app = new Client({ connectionString: isolated.url });
        await app.connect();
        try {
            await app.query('BEGIN');
            await app.query(WRITE_SYNC_RUNS);
            const settled = Promise.allSettled([
                db.transaction().execute(async (trx) => {
                    await up(trx);
                    await upSyncRuns(trx);
                })
            ]);
            await untilMigrationRetries();
            await app.query(WRITE_TRANSACTIONS);
            await app.query(WRITE_CONNECTIONS);
            await app.query('COMMIT');
            expect((await settled)[0].status).toBe('fulfilled');
        } finally {
            await app.end();
        }
    });
});

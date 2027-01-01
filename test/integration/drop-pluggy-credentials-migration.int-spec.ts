import { Kysely, PostgresDialect } from 'kysely';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { up as createPluggyCredentialsUp } from '../../migrations/20261012120000_create-pluggy-credentials';
import { up as addVerifiedWithUp } from '../../migrations/20261012120400_add-verified-with-to-pluggy-credentials';
import { down, up } from '../../migrations/20270101110000_drop-pluggy-credentials';
import { tablesWithoutCompanyCascade } from './support/company-cascade';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';

interface ColumnInfo {
    readonly column_name: string;
    readonly ordinal_position: number;
    readonly data_type: string;
    readonly udt_name: string;
    readonly is_nullable: string;
    readonly column_default: string | null;
}

interface ConstraintInfo {
    readonly conname: string;
    readonly contype: string;
    readonly definition: string;
}

interface IndexInfo {
    readonly indexname: string;
    readonly indexdef: string;
}

interface TableSchemaSnapshot {
    readonly columns: readonly ColumnInfo[];
    readonly constraints: readonly ConstraintInfo[];
    readonly indexes: readonly IndexInfo[];
}

interface OtherColumnInfo extends ColumnInfo {
    readonly table_name: string;
}

interface OtherConstraintInfo extends ConstraintInfo {
    readonly table_name: string;
}

interface OtherIndexInfo extends IndexInfo {
    readonly table_name: string;
}

interface OtherTablesSnapshot {
    readonly columns: readonly OtherColumnInfo[];
    readonly constraints: readonly OtherConstraintInfo[];
    readonly indexes: readonly OtherIndexInfo[];
}

interface SeededCredential {
    readonly id: string;
    readonly verifiedWith: string;
    readonly lastErrorCode: string | null;
    readonly createdAt: Date;
    readonly updatedAt: Date;
    readonly deletedAt: Date | null;
}

interface ConnectionRow {
    readonly id: string;
    readonly provider: string;
    readonly externalItemId: string;
    readonly status: string;
}

interface TransactionRow {
    readonly id: string;
    readonly source: string;
    readonly externalId: string;
    readonly amountMinor: string;
    readonly description: string;
}

interface AccountRow {
    readonly id: string;
    readonly name: string;
    readonly provider: string | null;
    readonly externalId: string | null;
}

interface SeededDataSnapshot {
    readonly connections: readonly ConnectionRow[];
    readonly transactions: readonly TransactionRow[];
    readonly accounts: readonly AccountRow[];
}

function requireFirstRow<T>(rows: readonly T[]): T {
    const first = rows[0];
    if (first === undefined) {
        throw new Error('expected at least one row');
    }
    return first;
}

describe('drop PluggyCredentials migration', () => {
    let isolated: IsolatedDatabase;
    let pg: Client;
    let db: Kysely<unknown>;

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('drop_pluggy_credentials');
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
        db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: isolated.url }) }) });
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

    async function tableExists(tableName: string): Promise<boolean> {
        const result = await pg.query<{ exists: boolean }>('SELECT to_regclass($1) IS NOT NULL AS exists', [`public."${tableName}"`]);
        return result.rows[0]?.exists === true;
    }

    async function tableSchemaOf(tableName: string): Promise<TableSchemaSnapshot> {
        const columns = await pg.query<ColumnInfo>(
            `SELECT column_name, ordinal_position, data_type, udt_name, is_nullable, column_default
               FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = $1
              ORDER BY ordinal_position`,
            [tableName]
        );
        const constraints = await pg.query<ConstraintInfo>(
            `SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
               FROM pg_constraint c
               JOIN pg_class r ON r.oid = c.conrelid
               JOIN pg_namespace n ON n.oid = r.relnamespace
              WHERE n.nspname = 'public' AND r.relname = $1
              ORDER BY c.conname`,
            [tableName]
        );
        const indexes = await pg.query<IndexInfo>(
            `SELECT indexname, indexdef
               FROM pg_indexes
              WHERE schemaname = 'public' AND tablename = $1
              ORDER BY indexname`,
            [tableName]
        );
        return { columns: columns.rows, constraints: constraints.rows, indexes: indexes.rows };
    }

    async function otherTablesSnapshot(): Promise<OtherTablesSnapshot> {
        const columns = await pg.query<OtherColumnInfo>(
            `SELECT c.table_name, c.column_name, c.ordinal_position, c.data_type, c.udt_name, c.is_nullable, c.column_default
               FROM information_schema.columns c
               JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
              WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.table_name <> 'PluggyCredentials'
              ORDER BY c.table_name, c.ordinal_position`
        );
        const constraints = await pg.query<OtherConstraintInfo>(
            `SELECT r.relname AS table_name, c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
               FROM pg_constraint c
               JOIN pg_class r ON r.oid = c.conrelid
               JOIN pg_namespace n ON n.oid = r.relnamespace
              WHERE n.nspname = 'public' AND r.relkind = 'r' AND r.relname <> 'PluggyCredentials'
              ORDER BY r.relname, c.conname`
        );
        const indexes = await pg.query<OtherIndexInfo>(
            `SELECT tablename AS table_name, indexname, indexdef
               FROM pg_indexes
              WHERE schemaname = 'public' AND tablename <> 'PluggyCredentials'
              ORDER BY tablename, indexname`
        );
        return { columns: columns.rows, constraints: constraints.rows, indexes: indexes.rows };
    }

    async function readSeededData(companyId: string): Promise<SeededDataSnapshot> {
        const connections = await pg.query<ConnectionRow>(
            `SELECT "id", "provider", "externalItemId", "status"
               FROM "BankConnections"
              WHERE "companyId" = $1
              ORDER BY "provider"`,
            [companyId]
        );
        const transactions = await pg.query<TransactionRow>(
            `SELECT "id", "source", "externalId", "amountMinor", "description"
               FROM "Transactions"
              WHERE "companyId" = $1
              ORDER BY "source"`,
            [companyId]
        );
        const accounts = await pg.query<AccountRow>(
            `SELECT "id", "name", "provider", "externalId"
               FROM "FinancialAccounts"
              WHERE "companyId" = $1`,
            [companyId]
        );
        return { connections: connections.rows, transactions: transactions.rows, accounts: accounts.rows };
    }

    async function insertCredential(
        companyId: string,
        overrides: { readonly sealerDriver?: string; readonly status?: string; readonly verifiedWith?: string } = {}
    ): Promise<SeededCredential> {
        const id = crypto.randomUUID();
        const sealerDriver = overrides.sealerDriver ?? 'local';
        const status = overrides.status ?? 'valid';
        if (overrides.verifiedWith !== undefined) {
            const result = await pg.query<SeededCredential>(
                `INSERT INTO "PluggyCredentials"
                   ("id", "companyId", "sealed", "sealerDriver", "clientIdHint", "status", "lastVerifiedAt", "verifiedWith")
                 VALUES ($1, $2, 'sealed-payload', $3, '3f9a…a5b6', $4, now(), $5)
                 RETURNING "id", "verifiedWith", "lastErrorCode", "createdAt", "updatedAt", "deletedAt"`,
                [id, companyId, sealerDriver, status, overrides.verifiedWith]
            );
            return requireFirstRow(result.rows);
        }
        const result = await pg.query<SeededCredential>(
            `INSERT INTO "PluggyCredentials"
               ("id", "companyId", "sealed", "sealerDriver", "clientIdHint", "status", "lastVerifiedAt")
             VALUES ($1, $2, 'sealed-payload', $3, '3f9a…a5b6', $4, now())
             RETURNING "id", "verifiedWith", "lastErrorCode", "createdAt", "updatedAt", "deletedAt"`,
            [id, companyId, sealerDriver, status]
        );
        return requireFirstRow(result.rows);
    }

    it('remove a tabela PluggyCredentials ao aplicar todas as migrações', async () => {
        expect(await tableExists('PluggyCredentials')).toBe(false);
    });

    it('o down recria PluggyCredentials vazia com exatamente a mesma estrutura das migrações antigas', async () => {
        try {
            await db.transaction().execute(async (trx) => {
                await createPluggyCredentialsUp(trx);
                await addVerifiedWithUp(trx);
            });
            const original = await tableSchemaOf('PluggyCredentials');

            await apply();
            expect(await tableExists('PluggyCredentials')).toBe(false);

            await revert();
            expect(await tableExists('PluggyCredentials')).toBe(true);
            const recreated = await tableSchemaOf('PluggyCredentials');
            const rows = await pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "PluggyCredentials"');

            expect(recreated).toEqual(original);
            expect(rows.rows[0]?.total).toBe(0);
            expect(await tablesWithoutCompanyCascade(pg)).toEqual([]);
        } finally {
            await apply();
        }
    });

    it('a tabela recriada pelo down impõe checks, índice único parcial e cascata, e o up remove mesmo com linhas', async () => {
        const companyId = crypto.randomUUID();
        const cascadeCompanyId = crypto.randomUUID();
        await pg.query('INSERT INTO "Companies" ("id", "name") VALUES ($1, $2), ($3, $4)', [
            companyId,
            'Empresa Migração',
            cascadeCompanyId,
            'Empresa Cascata'
        ]);

        try {
            await revert();

            const first = await insertCredential(companyId);
            expect(first.verifiedWith).toBe('mock');
            expect(first.lastErrorCode).toBeNull();
            expect(first.deletedAt).toBeNull();
            expect(first.createdAt).toBeInstanceOf(Date);
            expect(first.updatedAt).toBeInstanceOf(Date);

            await expect(insertCredential(companyId)).rejects.toThrow();
            await expect(insertCredential(cascadeCompanyId, { sealerDriver: 'plain' })).rejects.toThrow();
            await expect(insertCredential(cascadeCompanyId, { status: 'expired' })).rejects.toThrow();
            await expect(insertCredential(cascadeCompanyId, { verifiedWith: 'sandbox' })).rejects.toThrow();

            await pg.query('UPDATE "PluggyCredentials" SET "deletedAt" = now() WHERE "id" = $1', [first.id]);
            const replacement = await insertCredential(companyId, { sealerDriver: 'kms', status: 'invalid', verifiedWith: 'live' });
            expect(replacement.verifiedWith).toBe('live');

            await insertCredential(cascadeCompanyId);
            await pg.query('DELETE FROM "Companies" WHERE "id" = $1', [cascadeCompanyId]);
            const afterCascade = await pg.query<{ total: number }>(
                'SELECT count(*)::int AS total FROM "PluggyCredentials" WHERE "companyId" = $1',
                [cascadeCompanyId]
            );
            expect(afterCascade.rows[0]?.total).toBe(0);

            await apply();
            expect(await tableExists('PluggyCredentials')).toBe(false);
            await apply();
            expect(await tableExists('PluggyCredentials')).toBe(false);
        } finally {
            await apply();
            await pg.query('DELETE FROM "Companies" WHERE "id" IN ($1, $2)', [companyId, cascadeCompanyId]);
        }
    });

    it('subir e descer a migração mantém intactas todas as demais tabelas e os dados legados da Pluggy', async () => {
        const companyId = crypto.randomUUID();
        const accountId = crypto.randomUUID();
        const legacyConnectionId = crypto.randomUUID();
        const malvoConnectionId = crypto.randomUUID();
        const legacyTxId = crypto.randomUUID();
        const malvoTxId = crypto.randomUUID();
        await pg.query('INSERT INTO "Companies" ("id", "name") VALUES ($1, $2)', [companyId, 'Empresa Preservada']);
        await pg.query(
            `INSERT INTO "FinancialAccounts" ("id", "companyId", "kind", "name", "currency", "provider", "externalId")
             VALUES ($1, $2, 'checking', 'Conta Legada', 'BRL', 'pluggy', 'pluggy:acc-1')`,
            [accountId, companyId]
        );
        await pg.query(
            `INSERT INTO "BankConnections" ("id", "companyId", "provider", "externalItemId", "status")
             VALUES ($1, $2, 'pluggy', 'item-pluggy-1', 'active'),
                    ($3, $2, 'malvo', 'item-malvo-1', 'active')`,
            [legacyConnectionId, companyId, malvoConnectionId]
        );
        await pg.query(
            `INSERT INTO "Transactions"
               ("id", "companyId", "accountId", "source", "externalId", "date", "amountMinor", "currency",
                "description", "normalizedDescription", "categorySource")
             VALUES ($1, $2, $3, 'pluggy', 'pluggy:tx-1', '2026-09-10', -1500, 'BRL', 'Compra Legada', 'COMPRA LEGADA', 'none'),
                    ($4, $2, $3, 'bank_connection', 'malvo:tx-1', '2026-09-11', -2500, 'BRL', 'Compra Nova', 'COMPRA NOVA', 'none')`,
            [legacyTxId, companyId, accountId, malvoTxId]
        );

        try {
            const schemaBefore = await otherTablesSnapshot();
            const dataBefore = await readSeededData(companyId);

            await revert();
            expect(await tableExists('PluggyCredentials')).toBe(true);
            expect(await otherTablesSnapshot()).toEqual(schemaBefore);

            await apply();
            expect(await tableExists('PluggyCredentials')).toBe(false);
            expect(await otherTablesSnapshot()).toEqual(schemaBefore);
            expect(await readSeededData(companyId)).toEqual(dataBefore);
        } finally {
            await apply();
            await pg.query('DELETE FROM "Companies" WHERE "id" = $1', [companyId]);
        }
    });
});

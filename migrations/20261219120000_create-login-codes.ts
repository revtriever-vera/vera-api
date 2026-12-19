import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('LoginCodes')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('emailHash', 'text', (col) => col.notNull())
        .addColumn('codeHash', 'text', (col) => col.notNull())
        .addColumn('attempts', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('issuedAt', 'timestamptz', (col) => col.notNull())
        .addColumn('expiresAt', 'timestamptz', (col) => col.notNull())
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .execute();
    await sql`CREATE UNIQUE INDEX "LoginCodes_email_hash_unique" ON "LoginCodes" ("emailHash")`.execute(db);
    await sql`CREATE INDEX "LoginCodes_expires_at_idx" ON "LoginCodes" ("expiresAt")`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('LoginCodes').execute();
}

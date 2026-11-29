import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('Assets')
        .addColumn('companyId', 'uuid', (col) => col.references('Companies.id').onDelete('cascade'))
        .execute();
    await sql`CREATE INDEX "Assets_companyId_idx" ON "Assets" ("companyId") WHERE "companyId" IS NOT NULL`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`DROP INDEX IF EXISTS "Assets_companyId_idx"`.execute(db);
    await db.schema.alterTable('Assets').dropColumn('companyId').execute();
}

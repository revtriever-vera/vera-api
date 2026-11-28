import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('PortfolioHistoryRebuilds')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().unique().references('Companies.id').onDelete('cascade'))
        .addColumn('status', 'text', (col) => col.notNull().check(sql`"status" IN ('queued', 'running', 'ready', 'failed')`))
        .addColumn('requestedAt', 'timestamptz', (col) => col.notNull())
        .addColumn('startedAt', 'timestamptz')
        .addColumn('finishedAt', 'timestamptz')
        .addColumn('monthsWritten', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('PortfolioHistoryRebuilds').execute();
}

import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('BankPendingItemDeletions')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('connectionId', 'uuid', (col) => col.notNull())
        .addColumn('externalItemId', 'text', (col) => col.notNull())
        .addColumn('reason', 'text', (col) =>
            col.notNull().check(sql`"reason" IN ('disconnected', 'account_deleted', 'expired', 'orphan')`)
        )
        .addColumn('expectedAuthorizationRequestedAt', 'timestamptz(3)')
        .addColumn('attempts', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('lastAttemptAt', 'timestamptz')
        .addColumn('lastFailureReason', 'text')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .execute();
    await sql`
        CREATE UNIQUE INDEX "BankPendingItemDeletions_connectionId_externalItemId_unique"
        ON "BankPendingItemDeletions" ("connectionId", "externalItemId")
    `.execute(db);
    await sql`
        CREATE INDEX "BankPendingItemDeletions_lastAttemptAt_createdAt_idx"
        ON "BankPendingItemDeletions" ("lastAttemptAt" ASC NULLS FIRST, "createdAt" ASC)
    `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('BankPendingItemDeletions').execute();
}

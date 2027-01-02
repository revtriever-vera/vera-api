import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('TransactionImportChanges')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('importId', 'uuid', (col) => col.notNull().references('TransactionImports.id').onDelete('cascade'))
        .addColumn('transactionId', 'uuid', (col) => col.notNull().references('Transactions.id').onDelete('cascade'))
        .addColumn('kind', 'text', (col) => col.notNull().check(sql`"kind" IN ('updated', 'matched', 'identity')`))
        .addColumn('beforeState', 'jsonb', (col) => col.notNull())
        .addColumn('afterState', 'jsonb', (col) => col.notNull())
        .addColumn('categoryUpdated', 'boolean', (col) => col.notNull().defaultTo(false))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`clock_timestamp()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();

    await sql`CREATE UNIQUE INDEX "TransactionImportChanges_companyId_importId_transactionId_unique" ON "TransactionImportChanges" ("companyId", "importId", "transactionId") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`CREATE INDEX "TransactionImportChanges_companyId_transactionId_createdAt_idx" ON "TransactionImportChanges" ("companyId", "transactionId", "createdAt", "id") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`CREATE INDEX "TransactionImportChanges_companyId_importId_idx" ON "TransactionImportChanges" ("companyId", "importId") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`CREATE INDEX "TransactionImportChanges_companyId_afterExternalId_idx" ON "TransactionImportChanges" ("companyId", ("afterState"->>'externalId')) WHERE "deletedAt" IS NULL`.execute(
        db
    );

    await db.schema
        .alterTable('TransactionImports')
        .addColumn('createdAccount', 'boolean', (col) => col.notNull().defaultTo(false))
        .execute();
    await db.schema.alterTable('TransactionImports').addColumn('filledNumberLast4', 'char(4)').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('TransactionImports').dropColumn('filledNumberLast4').execute();
    await db.schema.alterTable('TransactionImports').dropColumn('createdAccount').execute();
    await db.schema.dropTable('TransactionImportChanges').execute();
}

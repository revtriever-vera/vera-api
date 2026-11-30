import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('AssetPeriodCloses')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('assetId', 'uuid', (col) => col.notNull().references('Assets.id').onDelete('cascade'))
        .addColumn('periodKind', 'text', (col) => col.notNull())
        .addColumn('periodEnd', 'date', (col) => col.notNull())
        .addColumn('price', sql`numeric(24, 10)`)
        .addColumn('adjustedPrice', sql`numeric(24, 10)`)
        .addColumn('currency', 'text', (col) => col.notNull())
        .addColumn('priceDate', 'date')
        .addColumn('source', 'text', (col) => col.notNull())
        .addColumn('missedAt', 'timestamptz')
        .addColumn('fetchedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .execute();
    await sql`CREATE UNIQUE INDEX "AssetPeriodCloses_assetId_periodKind_periodEnd_key" ON "AssetPeriodCloses" ("assetId", "periodKind", "periodEnd")`.execute(
        db
    );
    await sql`CREATE INDEX "AssetPeriodCloses_periodEnd_idx" ON "AssetPeriodCloses" ("periodEnd")`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('AssetPeriodCloses').execute();
}

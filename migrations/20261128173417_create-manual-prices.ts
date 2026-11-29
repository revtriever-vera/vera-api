import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('ManualPrices')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('assetId', 'uuid', (col) => col.notNull().references('Assets.id').onDelete('cascade'))
        .addColumn('price', 'numeric(28, 10)', (col) => col.notNull().check(sql`"price" > 0`))
        .addColumn('currency', 'text', (col) => col.notNull())
        .addColumn('priceDate', 'date', (col) => col.notNull())
        .addColumn('enteredPrice', 'numeric(28, 10)')
        .addColumn('enteredCurrency', 'text')
        .addColumn('exchangeRate', 'numeric(20, 10)')
        .addColumn('exchangeRateDate', 'date')
        .addColumn('createdBy', 'uuid', (col) => col.references('Users.id').onDelete('set null'))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();

    await sql`CREATE UNIQUE INDEX "ManualPrices_companyId_assetId_key" ON "ManualPrices" ("companyId", "assetId") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`CREATE INDEX "ManualPrices_assetId_idx" ON "ManualPrices" ("assetId")`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('ManualPrices').execute();
}

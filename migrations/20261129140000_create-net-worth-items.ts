import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('NetWorthItems')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('kind', 'text', (col) =>
            col
                .notNull()
                .check(
                    sql`"kind" IN ('fgts', 'pension_pgbl', 'pension_vgbl', 'real_estate', 'vehicle', 'other_asset', 'mortgage', 'vehicle_loan', 'personal_loan', 'card_installments', 'other_debt')`
                )
        )
        .addColumn('name', 'text', (col) => col.check(sql`char_length("name") BETWEEN 1 AND 60`))
        .addColumn('holderUserId', 'uuid', (col) => col.references('Users.id').onDelete('set null'))
        .addColumn('endedOn', 'date')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await sql`CREATE INDEX "NetWorthItems_company_holder" ON "NetWorthItems" ("companyId", "holderUserId") WHERE "deletedAt" IS NULL`.execute(
        db
    );

    await db.schema
        .createTable('NetWorthItemValues')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('itemId', 'uuid', (col) => col.notNull().references('NetWorthItems.id').onDelete('cascade'))
        .addColumn('valueDate', 'date', (col) => col.notNull())
        .addColumn('valueMinor', 'bigint', (col) => col.notNull().check(sql`"valueMinor" > 0`))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await sql`CREATE UNIQUE INDEX "NetWorthItemValues_item_date_unique" ON "NetWorthItemValues" ("itemId", "valueDate") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`CREATE INDEX "NetWorthItemValues_company_item" ON "NetWorthItemValues" ("companyId", "itemId", "valueDate") WHERE "deletedAt" IS NULL`.execute(
        db
    );
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('NetWorthItemValues').execute();
    await db.schema.dropTable('NetWorthItems').execute();
}

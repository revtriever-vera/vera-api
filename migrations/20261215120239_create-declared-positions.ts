import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('DeclaredPositions')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('product', 'text', (col) => col.notNull())
        .addColumn('institution', 'text')
        .addColumn('amountCents', 'bigint', (col) => col.notNull().check(sql`"amountCents" > 0`))
        .addColumn('currency', 'text', (col) => col.notNull())
        .addColumn('typeGroup', 'text', (col) => col.notNull())
        .addColumn('assetId', 'uuid', (col) => col.references('Assets.id'))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await db.schema.createIndex('DeclaredPositions_companyId_idx').on('DeclaredPositions').columns(['companyId', 'createdAt']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('DeclaredPositions').execute();
}

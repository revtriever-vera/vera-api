import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('InvestmentBalances')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('changeId', 'uuid', (col) => col.notNull())
        .addColumn('group', 'text', (col) =>
            col.notNull().check(sql`"group" IN ('fixed_income', 'stocks', 'real_estate_funds', 'international', 'crypto')`)
        )
        .addColumn('name', 'text')
        .addColumn('bank', 'text')
        .addColumn('product', 'text')
        .addColumn('valueMinor', 'bigint', (col) => col.notNull().check(sql`"valueMinor" BETWEEN 0 AND 9007199254740991`))
        .addColumn('valueDate', 'date', (col) => col.notNull())
        .addColumn('source', 'text', (col) => col.notNull().check(sql`"source" IN ('manual', 'contribution', 'text', 'image')`))
        .addColumn('isGroupTotal', 'boolean', (col) => col.notNull().defaultTo(false))
        .addColumn('uncertain', 'boolean', (col) => col.notNull().defaultTo(false))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await db.schema
        .createIndex('InvestmentBalances_company_group')
        .on('InvestmentBalances')
        .columns(['companyId', 'group'])
        .where(sql.ref('deletedAt'), 'is', null)
        .execute();
    await db.schema
        .createTable('InvestmentBalanceChanges')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().unique().references('Companies.id').onDelete('cascade'))
        .addColumn('changeId', 'uuid', (col) => col.notNull())
        .addColumn('balanceId', 'uuid', (col) => col.notNull())
        .addColumn('inverse', 'jsonb')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('InvestmentBalanceChanges').execute();
    await db.schema.dropTable('InvestmentBalances').execute();
}

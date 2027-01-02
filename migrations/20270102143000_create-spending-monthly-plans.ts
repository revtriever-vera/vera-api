import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('SpendingMonthlyPlans')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('kind', 'text', (col) => col.notNull().check(sql`"kind" in ('income', 'savings_goal')`))
        .addColumn('effectiveFrom', 'text', (col) => col.notNull().check(sql`"effectiveFrom" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`))
        .addColumn('defined', 'boolean', (col) => col.notNull().defaultTo(false))
        .addColumn('amountMinor', 'bigint', (col) => col.check(sql`"amountMinor" is null or "amountMinor" > 0`))
        .addColumn('revision', 'uuid')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await db.schema
        .createIndex('SpendingMonthlyPlans_company_kind_effective_unique')
        .unique()
        .on('SpendingMonthlyPlans')
        .columns(['companyId', 'kind', 'effectiveFrom'])
        .where(sql.ref('deletedAt'), 'is', null)
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('SpendingMonthlyPlans').execute();
}

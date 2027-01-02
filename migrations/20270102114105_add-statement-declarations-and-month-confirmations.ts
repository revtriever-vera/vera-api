import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('TransactionImports')
        .addColumn('declaredPeriodStart', 'date')
        .addColumn('declaredPeriodEnd', 'date')
        .addColumn('ledgerBalanceMinor', 'bigint')
        .addColumn('ledgerBalanceDate', 'date')
        .execute();
    await db.schema
        .createTable('SpendingMonthConfirmations')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('month', 'text', (col) => col.notNull().check(sql`"month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`))
        .addColumn('confirmed', 'boolean', (col) => col.notNull().defaultTo(false))
        .addColumn('revision', 'uuid')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await db.schema
        .createIndex('SpendingMonthConfirmations_company_month_unique')
        .unique()
        .on('SpendingMonthConfirmations')
        .columns(['companyId', 'month'])
        .where(sql.ref('deletedAt'), 'is', null)
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('SpendingMonthConfirmations').execute();
    await db.schema
        .alterTable('TransactionImports')
        .dropColumn('ledgerBalanceDate')
        .dropColumn('ledgerBalanceMinor')
        .dropColumn('declaredPeriodEnd')
        .dropColumn('declaredPeriodStart')
        .execute();
}

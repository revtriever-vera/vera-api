import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('NetWorthItems')
        .addColumn('installmentMinor', 'bigint', (col) => col.check(sql`"installmentMinor" > 0`))
        .addColumn('recurringSeriesId', 'uuid', (col) => col.references('RecurringSeries.id').onDelete('set null'))
        .execute();
    await db.schema
        .alterTable('NetWorthItemValues')
        .addColumn('installmentsLeft', 'integer', (col) => col.check(sql`"installmentsLeft" BETWEEN 1 AND 1200`))
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('NetWorthItemValues').dropColumn('installmentsLeft').execute();
    await db.schema.alterTable('NetWorthItems').dropColumn('recurringSeriesId').dropColumn('installmentMinor').execute();
}

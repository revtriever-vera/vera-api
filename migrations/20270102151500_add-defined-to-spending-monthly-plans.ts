import { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('SpendingMonthlyPlans')
        .addColumn('defined', 'boolean', (col) => col.notNull().defaultTo(false))
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('SpendingMonthlyPlans').dropColumn('defined').execute();
}

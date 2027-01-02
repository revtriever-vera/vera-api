import { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('Transactions').addColumn('categoryUndo', 'jsonb').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('Transactions').dropColumn('categoryUndo').execute();
}

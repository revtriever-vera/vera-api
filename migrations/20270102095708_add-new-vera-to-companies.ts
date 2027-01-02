import { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('Companies').addColumn('newVeraEnabled', 'boolean').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('Companies').dropColumn('newVeraEnabled').execute();
}

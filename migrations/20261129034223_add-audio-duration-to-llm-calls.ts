import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('LlmCalls')
        .addColumn('audioMs', 'integer', (col) => col.check(sql`"audioMs" >= 0`))
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('LlmCalls').dropColumn('audioMs').execute();
}

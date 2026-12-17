import { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('PortfolioSettings').addColumn('targetsDefinedAt', 'timestamptz').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('PortfolioSettings').dropColumn('targetsDefinedAt').execute();
}

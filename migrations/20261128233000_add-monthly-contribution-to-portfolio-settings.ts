import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('PortfolioSettings')
        .addColumn('monthlyContributionMinor', 'bigint', (col) =>
            col.check(sql`"monthlyContributionMinor" IS NULL OR "monthlyContributionMinor" BETWEEN 0 AND 100000000`)
        )
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('PortfolioSettings').dropColumn('monthlyContributionMinor').execute();
}

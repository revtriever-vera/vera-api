import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('PortfolioMonthlySnapshots')
        .addColumn('source', 'text', (col) =>
            col
                .notNull()
                .defaultTo('live')
                .check(sql`"source" IN ('live', 'rebuilt', 'report')`)
        )
        .addColumn('priceQuality', 'text', (col) =>
            col
                .notNull()
                .defaultTo('exact')
                .check(sql`"priceQuality" IN ('exact', 'estimated', 'missing')`)
        )
        .addColumn('notClosing', 'boolean', (col) => col.notNull().defaultTo(false))
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('PortfolioMonthlySnapshots')
        .dropColumn('notClosing')
        .dropColumn('priceQuality')
        .dropColumn('source')
        .execute();
}

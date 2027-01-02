import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('PortfolioGroupTargets')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().unique().references('Companies.id').onDelete('cascade'))
        .addColumn('fixedIncomeBps', 'integer', (col) => col.notNull().check(sql`"fixedIncomeBps" BETWEEN 0 AND 10000`))
        .addColumn('stocksBps', 'integer', (col) => col.notNull().check(sql`"stocksBps" BETWEEN 0 AND 10000`))
        .addColumn('realEstateFundsBps', 'integer', (col) => col.notNull().check(sql`"realEstateFundsBps" BETWEEN 0 AND 10000`))
        .addColumn('internationalBps', 'integer', (col) => col.notNull().check(sql`"internationalBps" BETWEEN 0 AND 10000`))
        .addColumn('cryptoBps', 'integer', (col) => col.notNull().check(sql`"cryptoBps" BETWEEN 0 AND 10000`))
        .addColumn('changeId', 'uuid', (col) => col.notNull())
        .addColumn('previousTargets', 'jsonb')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .addCheckConstraint(
            'PortfolioGroupTargets_sum_10000',
            sql`"fixedIncomeBps" + "stocksBps" + "realEstateFundsBps" + "internationalBps" + "cryptoBps" = 10000`
        )
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('PortfolioGroupTargets').execute();
}

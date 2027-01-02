import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('PortfolioGroupContributions')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('requestId', 'uuid', (col) => col.notNull())
        .addColumn('changeId', 'uuid', (col) => col.notNull())
        .addColumn('amountMinor', 'bigint', (col) => col.notNull().check(sql`"amountMinor" BETWEEN 1 AND 100000000000`))
        .addColumn('valueDate', 'date', (col) => col.notNull())
        .addColumn('requestedValueDate', 'date')
        .addColumn('totalBeforeMinor', 'bigint', (col) => col.notNull().check(sql`"totalBeforeMinor" BETWEEN 0 AND 9007199254740991`))
        .addColumn('totalAfterMinor', 'bigint', (col) => col.notNull().check(sql`"totalAfterMinor" BETWEEN 1 AND 9007199254740991`))
        .addColumn('allocations', 'jsonb', (col) => col.notNull())
        .addColumn('undoneAt', 'timestamptz')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .addCheckConstraint(
            'PortfolioGroupContributions_total_matches_amount',
            sql`"totalAfterMinor" = "totalBeforeMinor" + "amountMinor"`
        )
        .execute();
    await sql`CREATE UNIQUE INDEX "PortfolioGroupContributions_company_request_unique"
        ON "PortfolioGroupContributions" ("companyId", "requestId")
        WHERE "deletedAt" IS NULL`.execute(db);
    await db.schema
        .createIndex('PortfolioGroupContributions_company_change')
        .on('PortfolioGroupContributions')
        .columns(['companyId', 'changeId'])
        .where(sql.ref('deletedAt'), 'is', null)
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('PortfolioGroupContributions').execute();
}

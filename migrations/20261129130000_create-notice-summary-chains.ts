import { Kysely, sql } from 'kysely';

const LOCAL_DATE: string = '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('NoticeSummaryChains')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('emptyWeeks', 'integer', (col) =>
            col
                .notNull()
                .defaultTo(0)
                .check(sql`"emptyWeeks" >= 0`)
        )
        .addColumn('scheduledFor', 'text', (col) => col.check(sql`"scheduledFor" ~ ${sql.lit(LOCAL_DATE)}`))
        .addColumn('lastRunOn', 'text', (col) => col.check(sql`"lastRunOn" ~ ${sql.lit(LOCAL_DATE)}`))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await sql`CREATE UNIQUE INDEX "NoticeSummaryChains_company_unique" ON "NoticeSummaryChains" ("companyId")`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('NoticeSummaryChains').execute();
}

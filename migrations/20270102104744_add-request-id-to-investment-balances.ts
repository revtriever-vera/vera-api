import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('InvestmentBalances').addColumn('requestId', 'uuid').execute();
    await sql`CREATE UNIQUE INDEX "InvestmentBalances_company_request_group_unique"
        ON "InvestmentBalances" ("companyId", "requestId", "group")
        WHERE "requestId" IS NOT NULL`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`DROP INDEX IF EXISTS "InvestmentBalances_company_request_group_unique"`.execute(db);
    await db.schema.alterTable('InvestmentBalances').dropColumn('requestId').execute();
}

import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('InvestmentBalances')
        .addColumn('replacesKind', 'text', (col) => col.check(sql`"replacesKind" IN ('position', 'fixed_income')`))
        .addColumn('replacesId', 'uuid')
        .execute();
    await sql`ALTER TABLE "InvestmentBalances"
        ADD CONSTRAINT "InvestmentBalances_replaces_pair_check"
        CHECK (("replacesKind" IS NULL) = ("replacesId" IS NULL))`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances"
        ADD CONSTRAINT "InvestmentBalances_replaces_not_group_total_check"
        CHECK (NOT ("isGroupTotal" AND "replacesId" IS NOT NULL))`.execute(db);
    await sql`CREATE UNIQUE INDEX "InvestmentBalances_company_replaces_unique"
        ON "InvestmentBalances" ("companyId", "replacesKind", "replacesId")
        WHERE "replacesId" IS NOT NULL AND "deletedAt" IS NULL`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`DROP INDEX IF EXISTS "InvestmentBalances_company_replaces_unique"`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances" DROP CONSTRAINT IF EXISTS "InvestmentBalances_replaces_not_group_total_check"`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances" DROP CONSTRAINT IF EXISTS "InvestmentBalances_replaces_pair_check"`.execute(db);
    await db.schema.alterTable('InvestmentBalances').dropColumn('replacesId').dropColumn('replacesKind').execute();
}

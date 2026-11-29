import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`CREATE UNIQUE INDEX "PortfolioMonthlySnapshots_company_month_asset_source_unique" ON "PortfolioMonthlySnapshots" ("companyId", "month", "assetId", "source") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`DROP INDEX IF EXISTS "PortfolioMonthlySnapshots_company_month_asset_unique"`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`DELETE FROM "PortfolioMonthlySnapshots" AS "derived" WHERE "derived"."source" <> 'live' AND EXISTS (SELECT 1 FROM "PortfolioMonthlySnapshots" AS "live" WHERE "live"."companyId" = "derived"."companyId" AND "live"."month" = "derived"."month" AND "live"."assetId" = "derived"."assetId" AND "live"."source" = 'live')`.execute(
        db
    );
    await sql`CREATE UNIQUE INDEX "PortfolioMonthlySnapshots_company_month_asset_unique" ON "PortfolioMonthlySnapshots" ("companyId", "month", "assetId") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`DROP INDEX IF EXISTS "PortfolioMonthlySnapshots_company_month_asset_source_unique"`.execute(db);
}

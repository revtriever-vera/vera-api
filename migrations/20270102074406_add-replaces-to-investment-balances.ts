import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('InvestmentBalances')
        .addColumn('replacesKind', 'text', (col) => col.check(sql`"replacesKind" IN ('position', 'fixed_income')`))
        .addColumn('replacesId', 'uuid')
        .addColumn('replacesQuantity', sql`numeric(28,10)`, (col) => col.check(sql`"replacesQuantity" IS NULL OR "replacesQuantity" >= 0`))
        .addColumn('replacesAveragePrice', sql`numeric(24,8)`, (col) =>
            col.check(sql`"replacesAveragePrice" IS NULL OR "replacesAveragePrice" >= 0`)
        )
        .addColumn('replacesAppliedMinor', 'bigint', (col) => col.check(sql`"replacesAppliedMinor" IS NULL OR "replacesAppliedMinor" > 0`))
        .addColumn('replacesAppliedAt', 'date')
        .addColumn('replacesCurrency', 'text')
        .execute();
    await sql`ALTER TABLE "InvestmentBalances"
        ADD CONSTRAINT "InvestmentBalances_replaces_pair_check"
        CHECK (("replacesKind" IS NULL) = ("replacesId" IS NULL))`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances"
        ADD CONSTRAINT "InvestmentBalances_replaces_not_group_total_check"
        CHECK (NOT ("isGroupTotal" AND "replacesId" IS NOT NULL))`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances"
        ADD CONSTRAINT "InvestmentBalances_replaces_snapshot_check"
        CHECK (
            ("replacesKind" IS NULL AND "replacesQuantity" IS NULL AND "replacesAveragePrice" IS NULL
                AND "replacesAppliedMinor" IS NULL AND "replacesAppliedAt" IS NULL AND "replacesCurrency" IS NULL)
            OR ("replacesKind" = 'position' AND "replacesQuantity" IS NOT NULL
                AND "replacesAppliedMinor" IS NULL AND "replacesAppliedAt" IS NULL AND "replacesCurrency" IS NULL)
            OR ("replacesKind" = 'fixed_income' AND "replacesQuantity" IS NULL AND "replacesAveragePrice" IS NULL
                AND "replacesAppliedMinor" IS NOT NULL AND "replacesAppliedAt" IS NOT NULL AND "replacesCurrency" IS NOT NULL)
        )`.execute(db);
    await sql`CREATE UNIQUE INDEX "InvestmentBalances_company_replaces_unique"
        ON "InvestmentBalances" ("companyId", "replacesKind", "replacesId")
        WHERE "replacesId" IS NOT NULL AND "deletedAt" IS NULL`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`DROP INDEX IF EXISTS "InvestmentBalances_company_replaces_unique"`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances" DROP CONSTRAINT IF EXISTS "InvestmentBalances_replaces_snapshot_check"`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances" DROP CONSTRAINT IF EXISTS "InvestmentBalances_replaces_not_group_total_check"`.execute(db);
    await sql`ALTER TABLE "InvestmentBalances" DROP CONSTRAINT IF EXISTS "InvestmentBalances_replaces_pair_check"`.execute(db);
    await db.schema
        .alterTable('InvestmentBalances')
        .dropColumn('replacesCurrency')
        .dropColumn('replacesAppliedAt')
        .dropColumn('replacesAppliedMinor')
        .dropColumn('replacesAveragePrice')
        .dropColumn('replacesQuantity')
        .dropColumn('replacesId')
        .dropColumn('replacesKind')
        .execute();
}

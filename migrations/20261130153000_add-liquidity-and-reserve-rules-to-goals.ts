import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "FixedIncomeTitles"
        ADD COLUMN "liquidity" text CHECK ("liquidity" IN ('daily', 'at_maturity'))`.execute(db);
    await sql`ALTER TABLE "Goals" DROP CONSTRAINT IF EXISTS "Goals_kind_check"`.execute(db);
    await sql`ALTER TABLE "Goals"
        ADD CONSTRAINT "Goals_kind_check" CHECK ("kind" IN ('emergency_reserve', 'travel', 'car', 'home_down_payment', 'other'))`.execute(
        db
    );
    await sql`ALTER TABLE "Goals" ALTER COLUMN "targetDate" DROP NOT NULL`.execute(db);
    await sql`ALTER TABLE "Goals"
        ADD CONSTRAINT "Goals_target_date_required" CHECK ("targetDate" IS NOT NULL OR "kind" = 'emergency_reserve')`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "Goals" DROP CONSTRAINT IF EXISTS "Goals_target_date_required"`.execute(db);
    await sql`UPDATE "Goals" SET "targetDate" = "planStartMonth" + interval '1 year' WHERE "targetDate" IS NULL`.execute(db);
    await sql`ALTER TABLE "Goals" ALTER COLUMN "targetDate" SET NOT NULL`.execute(db);
    await sql`UPDATE "Goals" SET "kind" = 'other' WHERE "kind" = 'car'`.execute(db);
    await sql`ALTER TABLE "Goals" DROP CONSTRAINT IF EXISTS "Goals_kind_check"`.execute(db);
    await sql`ALTER TABLE "Goals"
        ADD CONSTRAINT "Goals_kind_check" CHECK ("kind" IN ('emergency_reserve', 'travel', 'home_down_payment', 'other'))`.execute(db);
    await sql`ALTER TABLE "FixedIncomeTitles" DROP COLUMN "liquidity"`.execute(db);
}

import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "InvestmentImports" DROP CONSTRAINT "InvestmentImports_source_check"`.execute(db);
    await sql`ALTER TABLE "InvestmentImports" ADD CONSTRAINT "InvestmentImports_source_check" CHECK ("source" IN ('b3', 'crypto_csv', 'model', 'manual'))`.execute(
        db
    );
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "InvestmentImports" DROP CONSTRAINT "InvestmentImports_source_check"`.execute(db);
    await sql`ALTER TABLE "InvestmentImports" ADD CONSTRAINT "InvestmentImports_source_check" CHECK ("source" IN ('b3', 'crypto_csv', 'model')) NOT VALID`.execute(
        db
    );
}

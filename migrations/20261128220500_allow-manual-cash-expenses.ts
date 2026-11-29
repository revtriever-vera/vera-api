import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "Transactions" DROP CONSTRAINT "Transactions_source_check"`.execute(db);
    await sql`ALTER TABLE "Transactions" ADD CONSTRAINT "Transactions_source_check" CHECK ("source" IN ('pluggy', 'ofx', 'csv', 'model', 'sample', 'manual'))`.execute(
        db
    );
    await sql`ALTER TABLE "FinancialAccounts" DROP CONSTRAINT "FinancialAccounts_kind_check"`.execute(db);
    await sql`ALTER TABLE "FinancialAccounts" ADD CONSTRAINT "FinancialAccounts_kind_check" CHECK ("kind" IN ('checking', 'savings', 'credit_card', 'other', 'cash'))`.execute(
        db
    );
    await sql`CREATE UNIQUE INDEX "FinancialAccounts_companyId_cash_unique" ON "FinancialAccounts" ("companyId") WHERE "kind" = 'cash' AND "deletedAt" IS NULL`.execute(
        db
    );
    await sql`ALTER TABLE "WhatsAppPendingActions" DROP CONSTRAINT "WhatsAppPendingActions_kind_check"`.execute(db);
    await sql`ALTER TABLE "WhatsAppPendingActions" ADD CONSTRAINT "WhatsAppPendingActions_kind_check" CHECK ("kind" IN ('calendar_create', 'reminder_create', 'reminder_delete', 'transaction_create'))`.execute(
        db
    );
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "WhatsAppPendingActions" DROP CONSTRAINT "WhatsAppPendingActions_kind_check"`.execute(db);
    await sql`ALTER TABLE "WhatsAppPendingActions" ADD CONSTRAINT "WhatsAppPendingActions_kind_check" CHECK ("kind" IN ('calendar_create', 'reminder_create', 'reminder_delete')) NOT VALID`.execute(
        db
    );
    await sql`DROP INDEX IF EXISTS "FinancialAccounts_companyId_cash_unique"`.execute(db);
    await sql`ALTER TABLE "FinancialAccounts" DROP CONSTRAINT "FinancialAccounts_kind_check"`.execute(db);
    await sql`ALTER TABLE "FinancialAccounts" ADD CONSTRAINT "FinancialAccounts_kind_check" CHECK ("kind" IN ('checking', 'savings', 'credit_card', 'other')) NOT VALID`.execute(
        db
    );
    await sql`ALTER TABLE "Transactions" DROP CONSTRAINT "Transactions_source_check"`.execute(db);
    await sql`ALTER TABLE "Transactions" ADD CONSTRAINT "Transactions_source_check" CHECK ("source" IN ('pluggy', 'ofx', 'csv', 'model', 'sample')) NOT VALID`.execute(
        db
    );
}

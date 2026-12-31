import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`LOCK TABLE "BankSyncRuns" IN ACCESS EXCLUSIVE MODE`.execute(db);
    await sql`ALTER TABLE "BankSyncRuns" DROP CONSTRAINT "BankSyncRuns_trigger_check"`.execute(db);
    await sql`
        ALTER TABLE "BankSyncRuns"
        ADD CONSTRAINT "BankSyncRuns_trigger_check"
        CHECK ("trigger" IN ('initial', 'daily', 'manual', 'webhook', 'credentials_rotated')) NOT VALID
    `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`LOCK TABLE "BankSyncRuns" IN ACCESS EXCLUSIVE MODE`.execute(db);
    const existing = await sql<{ exists: boolean }>`
        SELECT EXISTS (
            SELECT 1 FROM "BankSyncRuns"
            WHERE "trigger" = 'webhook'
        ) AS "exists"
    `.execute(db);
    if (existing.rows[0]?.exists === true) {
        throw new Error('Cannot revert migration: BankSyncRuns still has rows with trigger = webhook');
    }
    await sql`ALTER TABLE "BankSyncRuns" DROP CONSTRAINT "BankSyncRuns_trigger_check"`.execute(db);
    await sql`
        ALTER TABLE "BankSyncRuns"
        ADD CONSTRAINT "BankSyncRuns_trigger_check"
        CHECK ("trigger" IN ('initial', 'daily', 'manual', 'credentials_rotated')) NOT VALID
    `.execute(db);
}

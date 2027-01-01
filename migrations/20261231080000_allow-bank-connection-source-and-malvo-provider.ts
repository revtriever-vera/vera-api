import { Kysely, sql } from 'kysely';

async function lockMigrationTables(db: Kysely<unknown>): Promise<void> {
    await sql`
        DO $$
        BEGIN
            FOR attempt IN 1..300 LOOP
                BEGIN
                    LOCK TABLE "BankConnections", "Transactions", "BankSyncRuns" IN ACCESS EXCLUSIVE MODE NOWAIT;
                    RETURN;
                EXCEPTION WHEN lock_not_available THEN
                    PERFORM pg_sleep(0.1);
                END;
            END LOOP;
            RAISE EXCEPTION 'Could not lock BankConnections, Transactions and BankSyncRuns after 300 attempts';
        END $$
    `.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
    await lockMigrationTables(db);
    await sql`ALTER TABLE "Transactions" DROP CONSTRAINT "Transactions_source_check"`.execute(db);
    await sql`
        ALTER TABLE "Transactions"
        ADD CONSTRAINT "Transactions_source_check"
        CHECK ("source" IN ('pluggy', 'bank_connection', 'ofx', 'csv', 'model', 'sample', 'manual')) NOT VALID
    `.execute(db);
    await sql`ALTER TABLE "BankConnections" DROP CONSTRAINT "BankConnections_provider_check"`.execute(db);
    await sql`
        ALTER TABLE "BankConnections"
        ADD CONSTRAINT "BankConnections_provider_check"
        CHECK ("provider" IN ('pluggy', 'malvo')) NOT VALID
    `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await lockMigrationTables(db);
    const transactions = await sql<{ exists: boolean }>`
        SELECT EXISTS (SELECT 1 FROM "Transactions" WHERE "source" = 'bank_connection') AS "exists"
    `.execute(db);
    if (transactions.rows[0]?.exists === true) {
        throw new Error('Cannot revert migration: Transactions still has rows with source = bank_connection');
    }
    const connections = await sql<{ exists: boolean }>`
        SELECT EXISTS (SELECT 1 FROM "BankConnections" WHERE "provider" = 'malvo') AS "exists"
    `.execute(db);
    if (connections.rows[0]?.exists === true) {
        throw new Error('Cannot revert migration: BankConnections still has rows with provider = malvo');
    }
    await sql`ALTER TABLE "BankConnections" DROP CONSTRAINT "BankConnections_provider_check"`.execute(db);
    await sql`
        ALTER TABLE "BankConnections"
        ADD CONSTRAINT "BankConnections_provider_check"
        CHECK ("provider" IN ('pluggy')) NOT VALID
    `.execute(db);
    await sql`ALTER TABLE "Transactions" DROP CONSTRAINT "Transactions_source_check"`.execute(db);
    await sql`
        ALTER TABLE "Transactions"
        ADD CONSTRAINT "Transactions_source_check"
        CHECK ("source" IN ('pluggy', 'ofx', 'csv', 'model', 'sample', 'manual')) NOT VALID
    `.execute(db);
}

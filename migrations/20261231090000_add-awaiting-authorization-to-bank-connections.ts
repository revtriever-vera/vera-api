import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`LOCK TABLE "BankConnections" IN ACCESS EXCLUSIVE MODE`.execute(db);
    await db.schema
        .alterTable('BankConnections')
        .addColumn('connectorId', 'integer')
        .addColumn('authorizationRequestedAt', 'timestamptz')
        .execute();
    await db.schema
        .alterTable('BankConnections')
        .alterColumn('externalItemId', (col) => col.dropNotNull())
        .execute();
    await sql`ALTER TABLE "BankConnections" DROP CONSTRAINT "BankConnections_status_check"`.execute(db);
    await sql`
        ALTER TABLE "BankConnections"
        ADD CONSTRAINT "BankConnections_status_check"
        CHECK ("status" IN ('awaiting_authorization', 'active', 'needs_attention', 'revoked', 'paused', 'expired', 'disconnected')) NOT VALID
    `.execute(db);
    await sql`
        CREATE UNIQUE INDEX "BankConnections_companyId_provider_connectorId_awaiting_unique"
        ON "BankConnections" ("companyId", "provider", "connectorId")
        WHERE "deletedAt" IS NULL AND "status" = 'awaiting_authorization' AND "connectorId" IS NOT NULL
    `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`LOCK TABLE "BankConnections" IN ACCESS EXCLUSIVE MODE`.execute(db);
    const pending = await sql<{ exists: boolean }>`
        SELECT EXISTS (
            SELECT 1 FROM "BankConnections"
            WHERE "externalItemId" IS NULL OR "status" IN ('awaiting_authorization', 'expired')
        ) AS "exists"
    `.execute(db);
    if (pending.rows[0]?.exists === true) {
        throw new Error('Cannot revert migration: BankConnections still has awaiting_authorization, expired or null externalItemId rows');
    }
    await sql`DROP INDEX IF EXISTS "BankConnections_companyId_provider_connectorId_awaiting_unique"`.execute(db);
    await sql`ALTER TABLE "BankConnections" DROP CONSTRAINT "BankConnections_status_check"`.execute(db);
    await sql`
        ALTER TABLE "BankConnections"
        ADD CONSTRAINT "BankConnections_status_check"
        CHECK ("status" IN ('active', 'needs_attention', 'revoked', 'paused', 'disconnected')) NOT VALID
    `.execute(db);
    await db.schema
        .alterTable('BankConnections')
        .alterColumn('externalItemId', (col) => col.setNotNull())
        .execute();
    await db.schema
        .alterTable('BankConnections')
        .dropColumn('authorizationRequestedAt')
        .dropColumn('connectorId')
        .execute();
}

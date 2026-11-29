import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('TransactionImports')
        .addColumn('channel', 'text', (col) =>
            col
                .notNull()
                .defaultTo('upload')
                .check(sql`"channel" IN ('upload', 'email')`)
        )
        .execute();

    await sql`ALTER TABLE "InboxItems" DROP CONSTRAINT "InboxItems_status_check"`.execute(db);
    await sql`ALTER TABLE "InboxItems" ADD CONSTRAINT "InboxItems_status_check" CHECK ("status" IN ('received', 'ready', 'needs_permission', 'cap_reached', 'unreadable', 'new_sender', 'forwarding_confirmation', 'confirmed'))`.execute(
        db
    );
    await db.schema.alterTable('InboxItems').addColumn('forwardingCode', 'text').addColumn('confirmedAt', 'timestamptz').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('InboxItems').dropColumn('confirmedAt').dropColumn('forwardingCode').execute();
    await sql`ALTER TABLE "InboxItems" DROP CONSTRAINT "InboxItems_status_check"`.execute(db);
    await sql`ALTER TABLE "InboxItems" ADD CONSTRAINT "InboxItems_status_check" CHECK ("status" IN ('received', 'ready', 'needs_permission', 'cap_reached', 'unreadable')) NOT VALID`.execute(
        db
    );
    await db.schema.alterTable('TransactionImports').dropColumn('channel').execute();
}

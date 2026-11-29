import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('InboxSettings')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().unique().references('Companies.id').onDelete('cascade'))
        .addColumn('readAttachmentsWithModel', 'boolean', (col) => col.notNull().defaultTo(false))
        .addColumn('updatedByUserId', 'uuid')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .execute();

    await sql`ALTER TABLE "InboxItems" DROP CONSTRAINT "InboxItems_status_check"`.execute(db);
    await sql`ALTER TABLE "InboxItems" ADD CONSTRAINT "InboxItems_status_check" CHECK ("status" IN ('received', 'ready', 'needs_permission', 'cap_reached', 'unreadable'))`.execute(
        db
    );
    await db.schema.alterTable('InboxItems').addColumn('statusReason', 'text').execute();

    await db.schema
        .alterTable('InboxAttachments')
        .addColumn('readStatus', 'text', (col) => col.check(sql`"readStatus" IN ('ready', 'unreadable')`))
        .addColumn('readReason', 'text')
        .addColumn('modelPreviewId', 'uuid')
        .addColumn('reading', 'jsonb')
        .addColumn('readAt', 'timestamptz')
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .alterTable('InboxAttachments')
        .dropColumn('updatedAt')
        .dropColumn('readAt')
        .dropColumn('reading')
        .dropColumn('modelPreviewId')
        .dropColumn('readReason')
        .dropColumn('readStatus')
        .execute();
    await db.schema.alterTable('InboxItems').dropColumn('statusReason').execute();
    await sql`ALTER TABLE "InboxItems" DROP CONSTRAINT "InboxItems_status_check"`.execute(db);
    await sql`ALTER TABLE "InboxItems" ADD CONSTRAINT "InboxItems_status_check" CHECK ("status" IN ('received'))`.execute(db);
    await db.schema.dropTable('InboxSettings').execute();
}

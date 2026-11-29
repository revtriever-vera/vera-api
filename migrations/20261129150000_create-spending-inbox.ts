import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('InboxAddresses')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().unique().references('Companies.id').onDelete('cascade'))
        .addColumn('seed', 'text', (col) => col.notNull())
        .addColumn('codeHash', 'text', (col) => col.notNull().unique())
        .addColumn('enabled', 'boolean', (col) => col.notNull().defaultTo(true))
        .addColumn('rotatedAt', 'timestamptz')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .execute();

    await db.schema
        .createTable('InboxSenders')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('email', 'text', (col) => col.notNull())
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await sql`CREATE UNIQUE INDEX "InboxSenders_companyId_email_live" ON "InboxSenders" ("companyId", "email") WHERE "deletedAt" IS NULL`.execute(
        db
    );

    await db.schema
        .createTable('InboxItems')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('messageId', 'text', (col) => col.notNull())
        .addColumn('fromEmail', 'text', (col) => col.notNull())
        .addColumn('subject', 'text')
        .addColumn('sentAt', 'timestamptz')
        .addColumn('senderStatus', 'text', (col) => col.notNull().check(sql`"senderStatus" IN ('known', 'new')`))
        .addColumn('status', 'text', (col) => col.notNull().check(sql`"status" IN ('received')`))
        .addColumn('sizeBytes', 'integer', (col) => col.notNull())
        .addColumn('attachmentsDiscarded', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('expiresAt', 'timestamptz', (col) => col.notNull())
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addUniqueConstraint('InboxItems_companyId_messageId', ['companyId', 'messageId'])
        .execute();
    await db.schema.createIndex('InboxItems_companyId_createdAt').on('InboxItems').columns(['companyId', 'createdAt']).execute();

    await db.schema
        .createTable('InboxAttachments')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('itemId', 'uuid', (col) => col.notNull().references('InboxItems.id').onDelete('cascade'))
        .addColumn('position', 'integer', (col) => col.notNull())
        .addColumn('fileName', 'text', (col) => col.notNull())
        .addColumn('contentType', 'text', (col) => col.notNull())
        .addColumn('kind', 'text', (col) => col.notNull().check(sql`"kind" IN ('ofx', 'csv', 'pdf', 'image')`))
        .addColumn('sizeBytes', 'integer', (col) => col.notNull())
        .addColumn('sha256', 'text', (col) => col.notNull())
        .addColumn('sealed', 'text', (col) => col.notNull())
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addUniqueConstraint('InboxAttachments_itemId_position', ['itemId', 'position'])
        .execute();
    await db.schema.createIndex('InboxAttachments_companyId_itemId').on('InboxAttachments').columns(['companyId', 'itemId']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('InboxAttachments').execute();
    await db.schema.dropTable('InboxItems').execute();
    await db.schema.dropTable('InboxSenders').execute();
    await db.schema.dropTable('InboxAddresses').execute();
}

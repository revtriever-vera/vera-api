import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('NoticeChannelChoices')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('userId', 'uuid', (col) => col.notNull().references('Users.id').onDelete('cascade'))
        .addColumn('channel', 'text', (col) => col.notNull().check(sql`"channel" IN ('whatsapp', 'email')`))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await sql`CREATE UNIQUE INDEX "NoticeChannelChoices_company_user_unique" ON "NoticeChannelChoices" ("companyId", "userId")`.execute(db);

    await db.schema
        .alterTable('NoticeMessages')
        .addColumn('format', 'text', (col) => col.check(sql`"format" IN ('text', 'template')`))
        .addColumn('providerMessageId', 'uuid')
        .execute();
    await sql`CREATE INDEX "NoticeMessages_company_provider_message_idx" ON "NoticeMessages" ("companyId", "providerMessageId") WHERE "providerMessageId" IS NOT NULL`.execute(
        db
    );

    await db.schema.alterTable('WhatsAppTemplateRegistrations').addColumn('category', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.alterTable('WhatsAppTemplateRegistrations').dropColumn('category').execute();
    await sql`DROP INDEX IF EXISTS "NoticeMessages_company_provider_message_idx"`.execute(db);
    await db.schema.alterTable('NoticeMessages').dropColumn('providerMessageId').dropColumn('format').execute();
    await db.schema.dropTable('NoticeChannelChoices').execute();
}

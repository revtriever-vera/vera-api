import { Kysely, sql } from 'kysely';

const LOCAL_DATE: string = '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';

export async function up(db: Kysely<unknown>): Promise<void> {
    await db.schema
        .createTable('NoticeMessages')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('userId', 'uuid', (col) => col.notNull().references('Users.id').onDelete('cascade'))
        .addColumn('kind', 'text', (col) => col.notNull().check(sql`"kind" IN ('notice', 'summary')`))
        .addColumn('localDate', 'text', (col) => col.notNull().check(sql`"localDate" ~ ${sql.lit(LOCAL_DATE)}`))
        .addColumn('slot', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('channel', 'text', (col) => col.notNull())
        .addColumn('status', 'text', (col) => col.notNull().check(sql`"status" IN ('prepared', 'delivered', 'failed')`))
        .addColumn('title', 'text', (col) => col.notNull())
        .addColumn('body', 'text', (col) => col.notNull())
        .addColumn('noticeIds', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await sql`CREATE UNIQUE INDEX "NoticeMessages_company_user_kind_date_slot_unique" ON "NoticeMessages" ("companyId", "userId", "kind", "localDate", "slot")`.execute(
        db
    );

    await db.schema
        .createTable('Notices')
        .addColumn('id', 'uuid', (col) => col.primaryKey())
        .addColumn('companyId', 'uuid', (col) => col.notNull().references('Companies.id').onDelete('cascade'))
        .addColumn('userId', 'uuid', (col) => col.notNull().references('Users.id').onDelete('cascade'))
        .addColumn('type', 'text', (col) => col.notNull())
        .addColumn('key', 'text', (col) => col.notNull())
        .addColumn('data', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
        .addColumn('priority', 'integer', (col) => col.notNull())
        .addColumn('status', 'text', (col) => col.notNull().check(sql`"status" IN ('pending', 'sent', 'list_only', 'expired')`))
        .addColumn('reason', 'text')
        .addColumn('expiresOn', 'text', (col) => col.notNull().check(sql`"expiresOn" ~ ${sql.lit(LOCAL_DATE)}`))
        .addColumn('deliverOn', 'text', (col) => col.check(sql`"deliverOn" ~ ${sql.lit(LOCAL_DATE)}`))
        .addColumn('sentOn', 'text', (col) => col.check(sql`"sentOn" ~ ${sql.lit(LOCAL_DATE)}`))
        .addColumn('channel', 'text')
        .addColumn('messageId', 'uuid', (col) => col.references('NoticeMessages.id').onDelete('set null'))
        .addColumn('seenAt', 'timestamptz')
        .addColumn('createdAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('updatedAt', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('deletedAt', 'timestamptz')
        .execute();
    await sql`CREATE UNIQUE INDEX "Notices_company_user_type_key_unique" ON "Notices" ("companyId", "userId", "type", "key") WHERE "deletedAt" IS NULL`.execute(
        db
    );
    await sql`CREATE INDEX "Notices_company_user_pending_idx" ON "Notices" ("companyId", "userId", "deliverOn") WHERE "status" = 'pending' AND "deletedAt" IS NULL`.execute(
        db
    );
    await sql`CREATE INDEX "Notices_company_user_created_idx" ON "Notices" ("companyId", "userId", "createdAt")`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await db.schema.dropTable('Notices').execute();
    await db.schema.dropTable('NoticeMessages').execute();
}

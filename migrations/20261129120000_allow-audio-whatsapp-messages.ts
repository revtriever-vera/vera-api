import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "WhatsAppMessages" DROP CONSTRAINT "WhatsAppMessages_kind_check"`.execute(db);
    await sql`ALTER TABLE "WhatsAppMessages" ADD CONSTRAINT "WhatsAppMessages_kind_check" CHECK ("kind" IN ('text', 'template', 'interactive', 'button', 'unsupported', 'audio'))`.execute(
        db
    );
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "WhatsAppMessages" DROP CONSTRAINT "WhatsAppMessages_kind_check"`.execute(db);
    await sql`ALTER TABLE "WhatsAppMessages" ADD CONSTRAINT "WhatsAppMessages_kind_check" CHECK ("kind" IN ('text', 'template', 'interactive', 'button', 'unsupported')) NOT VALID`.execute(
        db
    );
}

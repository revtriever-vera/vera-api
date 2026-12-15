import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "AiConsents" DROP CONSTRAINT "AiConsents_source_check"`.execute(db);
    await sql`ALTER TABLE "AiConsents" ADD CONSTRAINT "AiConsents_source_check" CHECK ("source" IN ('summary_card', 'privacy_settings', 'whatsapp_link', 'onboarding'))`.execute(
        db
    );
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "AiConsents" DROP CONSTRAINT "AiConsents_source_check"`.execute(db);
    await sql`ALTER TABLE "AiConsents" ADD CONSTRAINT "AiConsents_source_check" CHECK ("source" IN ('summary_card', 'privacy_settings', 'whatsapp_link'))`.execute(
        db
    );
}

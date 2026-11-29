import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "LlmCalls" DROP CONSTRAINT "LlmCalls_driver_check"`.execute(db);
    await sql`ALTER TABLE "LlmCalls" ADD CONSTRAINT "LlmCalls_driver_check" CHECK ("driver" IN ('gateway', 'openai_compatible', 'mock', 'claude_code'))`.execute(
        db
    );
}

export async function down(db: Kysely<unknown>): Promise<void> {
    await sql`ALTER TABLE "LlmCalls" DROP CONSTRAINT "LlmCalls_driver_check"`.execute(db);
    await sql`ALTER TABLE "LlmCalls" ADD CONSTRAINT "LlmCalls_driver_check" CHECK ("driver" IN ('gateway', 'openai_compatible', 'mock')) NOT VALID`.execute(
        db
    );
}

import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { MockLlmDriver } from '../../src/core/llm/drivers/mock-llm.driver';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { AssistantTurnRequestedHandler } from '../../src/modules/assistant-chat/access/queue/assistant-turn.handler';
import { AssistantChatExporter } from '../../src/modules/assistant-chat/services/assistant-chat.exporter';
import { AssistantChatMemberLifecycle } from '../../src/modules/assistant-chat/services/assistant-chat.member-lifecycle';
import { AssistantConversationExport } from '../../src/modules/assistant-chat/domain/assistant-chat.types';
import { asRole } from '../support/as-role';
import { allowModel } from './support/ai-consent';
import { Account, AllocationHarness } from './support/allocation-harness';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const HOSTED_ENV: Record<string, string> = {
    DEPLOYMENT_MODE: 'hosted',
    WHATSAPP_ACCESS_TOKEN: 'hosted-token-1a2b3c4d5e6f',
    WHATSAPP_PHONE_NUMBER_ID: '104857600000099',
    WHATSAPP_VERIFY_TOKEN: 'hosted-verify-1a2b3c4d',
    WHATSAPP_APP_SECRET: 'hosted-app-secret-1a2b3c4d',
    WHATSAPP_WABA_ID: '200000000000099',
    WHATSAPP_DISPLAY_NUMBER: '+55 11 4000-0000',
    LLM_REPEAT_LIMIT: '1000'
};

const ONBOARDING: string = '/onboarding/conversation';
const ACTIONS: string = '/onboarding/conversation/actions';
const CURRENT: string = '/assistant/conversations/current';

interface ScriptMessage {
    readonly id: string;
    readonly role: string;
    readonly text: string;
    readonly payload?: { readonly open: boolean };
}

interface OnboardingBody {
    readonly conversationId: string;
    readonly status: string;
    readonly messages: ScriptMessage[];
}

interface CurrentBody {
    readonly conversationId: string | null;
    readonly messages: {
        readonly id: string;
        readonly role: string;
        readonly text: string;
        readonly status: string;
        readonly payload: Record<string, unknown> | null;
    }[];
}

interface StartedBody {
    readonly turnId: string;
    readonly conversationId: string;
}

interface TurnBody {
    readonly status: string;
    readonly answer?: { readonly text: string; readonly source: string };
}

interface ProblemBody {
    readonly type: string;
}

describe('o copiloto continua a conversa do onboarding', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let llm: MockLlmDriver;
    let generate: MockInstance;
    let cursor: number = 0;

    beforeAll(async () => {
        Object.assign(process.env, HOSTED_ENV);
        harness = await AllocationHarness.start('assistant_chat_onboarding', publisher);
        llm = harness.app.get(MockLlmDriver, { strict: false });
        generate = vi.spyOn(llm, 'generate');
    });

    beforeEach(() => {
        generate.mockClear();
    });

    afterAll(async () => {
        for (const key of Object.keys(HOSTED_ENV)) {
            Reflect.deleteProperty(process.env, key);
        }
        await harness.stop();
    });

    async function drain(account: Account): Promise<void> {
        while (cursor < publisher.published.length) {
            const message: PublishedMessage = publisher.published[cursor] as PublishedMessage;
            cursor += 1;
            if (message.type !== 'assistant-chat.turn.requested') {
                continue;
            }
            const envelope: QueueEnvelope = {
                type: message.type,
                requestId: 'int-test',
                companyId: account.company.id,
                occurredAt: new Date().toISOString(),
                trace: {},
                payload: message.payload
            };
            await harness.inCompany(account.company.id, async () =>
                harness.app.get(AssistantTurnRequestedHandler, { strict: false }).handle(envelope)
            );
        }
    }

    async function act(account: Account, body: Record<string, unknown>): Promise<OnboardingBody> {
        const response = await harness.call<OnboardingBody>(account.token, 'POST', ACTIONS, body);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function onboarding(account: Account): Promise<OnboardingBody> {
        const response = await harness.call<OnboardingBody>(account.token, 'GET', ONBOARDING);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function current(account: Account): Promise<CurrentBody> {
        const response = await harness.call<CurrentBody>(account.token, 'GET', CURRENT);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function ask(account: Account, body: Record<string, unknown>, reply: string): Promise<StartedBody> {
        llm.enqueue(reply);
        const started = await harness.call<StartedBody>(account.token, 'POST', '/assistant/turns', body);
        expect(started.status).toBe(202);
        await drain(account);
        return started.body;
    }

    async function turn(account: Account, id: string): Promise<{ status: number; body: TurnBody }> {
        return harness.call<TurnBody>(account.token, 'GET', `/assistant/turns/${id}`);
    }

    async function exportAs(owner: Account, person: Account, exporter: AssistantChatExporter): Promise<AssistantConversationExport[]> {
        return harness.app
            .get(AppContext)
            .run({ requestId: 'int-test', companyId: owner.company.id, userId: person.user.id, locale: 'pt-BR' }, async () =>
                exporter.exportAll()
            );
    }

    it('current devolve a conversa de onboarding para quem a começou, com o payload do roteiro, e o turno livre entra nela', async () => {
        const owner: Account = await allowModel(harness, await harness.signUp('onb_chat_paused'));
        const paused: OnboardingBody = await act(owner, { type: 'SKIP' });
        expect(paused.status).toBe('paused');
        const system: ScriptMessage | undefined = paused.messages.find((message: ScriptMessage) => message.role === 'system');

        const before: CurrentBody = await current(owner);

        expect(before.conversationId).toBe(paused.conversationId);
        expect(before.messages.map((message) => message.id)).toEqual(paused.messages.map((message: ScriptMessage) => message.id));
        expect(before.messages.map((message) => message.role)).toContain('system');
        expect(before.messages.every((message) => message.payload !== null)).toBe(true);
        expect(before.messages[0]?.payload).toMatchObject({ open: false });

        const started: StartedBody = await ask(owner, { text: 'onde vejo meus gastos?' }, 'Abra **Gastos** no menu.');

        expect(started.conversationId).toBe(paused.conversationId);
        const answered = await turn(owner, started.turnId);
        expect(answered.status).toBe(200);
        expect(answered.body).toMatchObject({ status: 'done', answer: { source: 'ai', text: 'Abra **Gastos** no menu.' } });
        const sentToModel: string = JSON.stringify(generate.mock.calls);
        expect(sentToModel).toContain('onde vejo meus gastos?');
        expect(sentToModel).not.toContain(system?.text ?? 'system line missing');
        const after: CurrentBody = await current(owner);
        expect(after.conversationId).toBe(paused.conversationId);
        expect(after.messages.slice(-2).map((message) => [message.role, message.payload])).toEqual([
            ['person', null],
            ['vera', null]
        ]);
        const script: OnboardingBody = await onboarding(owner);
        expect(after.messages.slice(0, -2).map((message) => message.payload?.open)).toEqual(
            script.messages.map((message: ScriptMessage) => message.payload?.open)
        );
        const kinds = await harness.pg.query('SELECT "kind" FROM "AssistantConversations" WHERE "companyId" = $1', [owner.company.id]);
        expect(kinds.rows).toEqual([{ kind: 'onboarding' }]);
    });

    it('na conversa de onboarding concluída o turno com conversationId funciona como num chat normal', async () => {
        const owner: Account = await allowModel(harness, await harness.signUp('onb_chat_done'));
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        const done: OnboardingBody = await act(owner, { type: 'FINISH_NOW' });
        expect(done.status).toBe('done');

        const started: StartedBody = await ask(
            owner,
            { conversationId: done.conversationId, text: 'como adiciono um ativo?' },
            'Use **Adicionar ativo** na carteira.'
        );

        expect(started.conversationId).toBe(done.conversationId);
        expect((await turn(owner, started.turnId)).body.status).toBe('done');
        const feedback = await harness.call(owner.token, 'POST', `/assistant/turns/${started.turnId}/feedback`, { helpful: false });
        expect(feedback.status).toBe(204);
    });

    it('uma conversa chat mais recente vence a de onboarding, e a de onboarding volta quando ela fica mais recente', async () => {
        const owner: Account = await allowModel(harness, await harness.signUp('onb_chat_recent'));
        const opened: OnboardingBody = await onboarding(owner);
        await harness.pg.query(`UPDATE "AssistantConversations" SET "lastMessageAt" = now() - interval '1 hour' WHERE "id" = $1`, [
            opened.conversationId
        ]);
        await harness.pg.query(
            `INSERT INTO "AssistantConversations" ("id","companyId","userId","kind","createdAt","lastMessageAt")
             VALUES ($1,$2,$3,'chat',now() - interval '2 hours',now() - interval '30 minutes')`,
            [crypto.randomUUID(), owner.company.id, owner.user.id]
        );

        const chat: CurrentBody = await current(owner);
        expect(chat.conversationId).not.toBe(opened.conversationId);

        await act(owner, { type: 'SKIP' });

        expect((await current(owner)).conversationId).toBe(opened.conversationId);
    });

    it('para outro membro nada muda: current não devolve a conversa de onboarding e o turno nela responde 404', async () => {
        const owner: Account = await allowModel(harness, await harness.signUp('onb_chat_member'));
        const editor: Account = await asRole(harness, owner, 'editor');
        const opened: OnboardingBody = await act(owner, { type: 'SKIP' });
        const started: StartedBody = await ask(owner, { text: 'quanto custa o Premium?' }, 'Veja o [Plano e uso](/settings/plan).');

        expect(await current(editor)).toMatchObject({ conversationId: null, messages: [] });
        const refused = await harness.call<ProblemBody>(editor.token, 'POST', '/assistant/turns', {
            conversationId: opened.conversationId,
            text: 'e agora?'
        });
        expect(refused.status).toBe(404);
        expect(refused.body.type).toBe('assistant.turn_not_found');
        expect((await turn(editor, started.turnId)).status).toBe(404);
        expect((await harness.call(editor.token, 'DELETE', `/assistant/conversations/${opened.conversationId}`)).status).toBe(404);
        const seen: OnboardingBody = await onboarding(editor);
        expect(seen.messages.map((message: ScriptMessage) => message.id)).toEqual(
            opened.messages.map((message: ScriptMessage) => message.id)
        );
        const own: StartedBody = await ask(editor, { text: 'onde fica a carteira?' }, 'Abra **Carteira** no menu.');
        expect(own.conversationId).not.toBe(opened.conversationId);
        expect((await current(editor)).conversationId).toBe(own.conversationId);
    });

    it('DELETE na conversa de onboarding apaga só as perguntas livres, responde 204 e mantém a conversa e o roteiro', async () => {
        const owner: Account = await allowModel(harness, await harness.signUp('onb_chat_delete'));
        const opened: OnboardingBody = await act(owner, { type: 'SKIP' });
        await ask(owner, { text: 'onde vejo meus gastos?' }, 'Abra **Gastos** no menu.');
        expect((await current(owner)).messages).toHaveLength(opened.messages.length + 2);

        const deleted = await harness.call(owner.token, 'DELETE', `/assistant/conversations/${opened.conversationId}`);

        expect(deleted.status).toBe(204);
        const after: CurrentBody = await current(owner);
        expect(after.conversationId).toBe(opened.conversationId);
        expect(after.messages.map((message) => message.id)).toEqual(opened.messages.map((message: ScriptMessage) => message.id));
        const kept: OnboardingBody = await onboarding(owner);
        expect(kept).toMatchObject({ conversationId: opened.conversationId, status: 'paused' });
        expect(kept.messages).toHaveLength(opened.messages.length);
        const free = await harness.pg.query('SELECT 1 FROM "AssistantMessages" WHERE "conversationId" = $1 AND "payload" IS NULL', [
            opened.conversationId
        ]);
        expect(free.rowCount).toBe(0);
    });

    it('as perguntas livres de quem começou não aparecem para outro Editor no roteiro, na exportação, e saem com a pessoa', async () => {
        const owner: Account = await allowModel(harness, await harness.signUp('onb_chat_privacy'));
        const editor: Account = await asRole(harness, owner, 'editor');
        const opened: OnboardingBody = await act(owner, { type: 'SKIP' });
        await ask(owner, { text: 'quanto gastei com mercado?' }, 'Veja em **Gastos**.');

        const seen: OnboardingBody = await onboarding(editor);
        expect(seen.messages.map((message: ScriptMessage) => message.text)).not.toContain('quanto gastei com mercado?');
        const exporter: AssistantChatExporter = harness.app.get(AssistantChatExporter, { strict: false });
        const asEditor: AssistantConversationExport[] = await exportAs(owner, editor, exporter);
        const asOwner: AssistantConversationExport[] = await exportAs(owner, owner, exporter);
        expect(JSON.stringify(asEditor)).not.toContain('quanto gastei com mercado?');
        expect(asEditor.find((item: AssistantConversationExport) => item.kind === 'onboarding')?.messages).toHaveLength(
            opened.messages.length
        );
        expect(JSON.stringify(asOwner)).toContain('quanto gastei com mercado?');

        const lifecycle: AssistantChatMemberLifecycle = harness.app.get(AssistantChatMemberLifecycle, { strict: false });
        await harness.inCompany(owner.company.id, async () => lifecycle.onMemberRemoved(owner.user.id));

        const rows = await harness.pg.query<{ payload: unknown }>('SELECT "payload" FROM "AssistantMessages" WHERE "conversationId" = $1', [
            opened.conversationId
        ]);
        expect(rows.rowCount).toBe(opened.messages.length);
        expect(rows.rows.every((row) => row.payload !== null)).toBe(true);
    });
});

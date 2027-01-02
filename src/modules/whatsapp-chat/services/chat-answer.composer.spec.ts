import { describe, expect, it, vi } from 'vitest';
import { GATEWAY_REFUSALS } from '../../../../test/support/gateway-refusals';
import { providerCallErrorOf } from '../../../core/llm/drivers/provider-failures';
import { LlmProviderUnavailableError } from '../../../core/llm/llm.errors';
import { AiConsentRequiredError } from '../../ai-assistant/services/ai-consent.service';
import { ResolvedSender } from '../../whatsapp-link/services/link-resolver.service';
import { ChatAnswerComposer } from './chat-answer.composer';
import { ChatConversation } from './chat-conversation.service';
import { ChatReplier } from './chat-replier.service';
import { CollectedTurn } from './chat-turn.collector';

const SENDER: ResolvedSender = { linkId: 'link', companyId: 'company', userId: 'user', locale: 'pt-BR' };
const TURN: CollectedTurn = { wamid: 'message', linkId: 'link', peer: 'peer', text: 'Quanto gastei?', receivedAt: new Date(), history: [] };

function build(unified: boolean) {
    const policy = vi.fn().mockResolvedValue({ unified });
    const enqueueText = vi.fn();
    const replier = new ChatReplier({ enqueueText } as never, {} as never, {} as never, {} as never, {} as never, { policy } as never);
    const telemetry = { turnFailed: vi.fn(), routed: vi.fn() };
    const ask = vi.fn();
    const composer = new ChatAnswerComposer({ ask } as never, {} as never, replier, telemetry as never);
    return { composer, replier, enqueueText, ask, telemetry, policy };
}

describe('WhatsApp sem permissão', () => {
    it.each([
        { unified: false, expected: 'totais agregados' },
        { unified: true, expected: 'perguntas e áudios' }
    ])('usa a mesma orientação na entrada e na revogação entre passos (tela nova $unified)', async ({ unified, expected }) => {
        const { composer, replier, enqueueText, ask, telemetry } = build(unified);
        const facts = { kind: 'text', text: TURN.text, consentGranted: false, gate: 'available', audio: 'on' };
        const conversation = new ChatConversation(
            replier,
            { of: vi.fn().mockResolvedValue(facts) } as never,
            {} as never,
            {} as never,
            {} as never,
            telemetry as never
        );
        await conversation.route({ sender: SENDER, message: { from: TURN.peer } as never, channel: {} as never });
        expect(enqueueText).toHaveBeenCalledWith(TURN.peer, expect.stringContaining(expected));

        ask.mockRejectedValueOnce(new AiConsentRequiredError());
        const answer = await composer.compose(SENDER, TURN);

        expect(answer).toEqual({ text: expect.stringContaining(expected), portfolio: false, proposals: [] });
        expect(enqueueText).toHaveBeenCalledWith(TURN.peer, answer.text);
        expect(telemetry.turnFailed).toHaveBeenCalledWith('ai.consent_required', SENDER.linkId);
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it.each(GATEWAY_REFUSALS)('responde à recusa do gateway sem repetir a pergunta (caso %#)', async (body) => {
        const { composer, ask, policy } = build(true);
        ask.mockRejectedValueOnce(new LlmProviderUnavailableError(providerCallErrorOf(body, false).logReason, 1));

        await expect(composer.compose(SENDER, TURN)).resolves.toEqual({
            text: expect.stringContaining('regras de privacidade'),
            portfolio: false,
            proposals: []
        });
        expect(ask).toHaveBeenCalledTimes(1);
        expect(policy).not.toHaveBeenCalled();
    });
});

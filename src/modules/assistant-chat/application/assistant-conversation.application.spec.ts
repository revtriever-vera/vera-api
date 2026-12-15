import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { LlmAvailabilityService } from '../../../core/llm/services/llm-availability.service';
import { AssistantMessage, TURN_TIMEOUT_MS } from '../domain/assistant-chat.types';
import { AssistantConversationDomain } from '../domain/assistant-conversation.domain';
import { AssistantMessageDomain } from '../domain/assistant-message.domain';
import { AssistantActionService } from '../services/assistant-action.service';
import { AssistantAccessService } from '../services/assistant-access.service';
import { AssistantChatLogService } from '../services/assistant-chat-log.service';
import { AssistantChatMetricsService } from '../services/assistant-chat-metrics.service';
import { AssistantTurnExpiry } from '../services/assistant-turn.expiry';
import { AssistantConversationApplication } from './assistant-conversation.application';

function build(enabled: boolean, row?: AssistantMessage): AssistantConversationApplication {
    const messages: AssistantMessageDomain = {
        latestOf: vi.fn().mockResolvedValue([row]),
        actionsOfTurns: vi.fn().mockResolvedValue([]),
        fail: vi.fn().mockResolvedValue(true)
    } as unknown as AssistantMessageDomain;
    const logs: AssistantChatLogService = { turnLost: vi.fn() } as unknown as AssistantChatLogService;
    const metrics: AssistantChatMetricsService = { turn: vi.fn() } as unknown as AssistantChatMetricsService;
    return new AssistantConversationApplication(
        { latestOfUser: vi.fn().mockResolvedValue(row ? { id: row.conversationId } : null) } as unknown as AssistantConversationDomain,
        messages,
        {} as unknown as AssistantActionService,
        { modeOf: vi.fn().mockResolvedValue('free'), usageOf: vi.fn().mockResolvedValue(null) } as unknown as AssistantAccessService,
        new AssistantTurnExpiry(messages, logs, metrics),
        { get: vi.fn().mockReturnValue({ userId: 'user-1' }) } as unknown as AppContext,
        logs,
        { enabled: vi.fn().mockResolvedValue(enabled) } as unknown as LlmAvailabilityService
    );
}

describe('AssistantConversationApplication.current', () => {
    it('limpa o rascunho já na primeira leitura do turno expirado', async () => {
        const createdAt: Date = new Date(Date.now() - TURN_TIMEOUT_MS - 1);
        const row: AssistantMessage = {
            id: 'turn-1',
            companyId: 'company-1',
            conversationId: 'conversation-1',
            role: 'vera',
            mode: 'ai',
            status: 'pending',
            text: 'Estou conferindo',
            toolsUsed: [],
            sent: null,
            payload: null,
            createdAt,
            updatedAt: createdAt
        };

        await expect(build(true, row).current()).resolves.toMatchObject({ messages: [{ id: row.id, status: 'failed', text: '' }] });
    });

    it('reports the model as on when the key is there', async () => {
        expect((await build(true).current()).enabled).toBe(true);
    });

    it('reports the model as off when there is no key', async () => {
        expect(await build(false).current()).toMatchObject({ conversationId: null, messages: [], enabled: false });
    });
});

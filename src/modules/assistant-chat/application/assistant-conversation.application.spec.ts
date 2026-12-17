import { describe, expect, it, vi } from 'vitest';
import { AppLocale } from '../../../shared/i18n/locale';
import { AppContext } from '../../../core/context/app-context.port';
import { LlmAvailabilityService } from '../../../core/llm/services/llm-availability.service';
import { TransactionReaderService } from '../../transactions/services/transaction-reader.service';
import { AssistantPendingActionDomain } from '../domain/assistant-pending-action.domain';
import { AssistantActionRegistry } from '../services/assistant-action.registry';
import { AssistantMessage, AssistantPendingAction, TURN_TIMEOUT_MS } from '../domain/assistant-chat.types';
import { AssistantConversationDomain } from '../domain/assistant-conversation.domain';
import { AssistantMessageDomain } from '../domain/assistant-message.domain';
import { AssistantTurnReader } from '../services/assistant-turn-reader.service';
import { AssistantActionService } from '../services/assistant-action.service';
import { AssistantAccessService } from '../services/assistant-access.service';
import { AssistantChatLogService } from '../services/assistant-chat-log.service';
import { AssistantChatMetricsService } from '../services/assistant-chat-metrics.service';
import { AssistantTurnExpiry } from '../services/assistant-turn.expiry';
import { AssistantConversationApplication } from './assistant-conversation.application';

function build(
    enabled: boolean,
    row?: AssistantMessage,
    actions: AssistantPendingAction[] = [],
    activeIds: string[] = [],
    locale: AppLocale = 'pt-BR'
): AssistantConversationApplication {
    const messages: AssistantMessageDomain = {
        latestOf: vi.fn().mockResolvedValue([row]),
        actionsOfTurns: vi.fn().mockResolvedValue(actions),
        fail: vi.fn().mockResolvedValue(true)
    } as unknown as AssistantMessageDomain;
    const logs: AssistantChatLogService = { turnLost: vi.fn() } as unknown as AssistantChatLogService;
    const metrics: AssistantChatMetricsService = { turn: vi.fn() } as unknown as AssistantChatMetricsService;
    const context: AppContext = { get: vi.fn().mockReturnValue({ userId: 'user-1', locale }) } as unknown as AppContext;
    const reader: TransactionReaderService = {
        activeIds: vi.fn().mockResolvedValue(new Set(activeIds))
    } as unknown as TransactionReaderService;
    const runner: AssistantActionService = new AssistantActionService(
        {} as AssistantPendingActionDomain,
        {} as AssistantActionRegistry,
        context,
        logs,
        reader
    );
    return new AssistantConversationApplication(
        { latestOfUser: vi.fn().mockResolvedValue(row ? { id: row.conversationId } : null) } as unknown as AssistantConversationDomain,
        messages,
        runner,
        { modeOf: vi.fn().mockResolvedValue('free'), usageOf: vi.fn().mockResolvedValue(null) } as unknown as AssistantAccessService,
        new AssistantTurnReader(messages, new AssistantTurnExpiry(messages, logs, metrics), runner, context),
        context,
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

const EXPENSE: { amountMinor: number; date: string; description: string } = { amountMinor: 4500, date: '2026-12-13', description: 'Ifood' };
const QUESTION: string = 'Lançar R$ 45,00 em Ifood, ontem, na conta Dinheiro?';
const RESULT: string = 'Lançado: R$ 45,00 em Ifood, ontem.';

function history(
    status: string,
    activeIds: string[],
    expiresAt: Date = new Date(Date.now() + 60_000),
    locale: AppLocale = 'pt-BR'
): AssistantConversationApplication {
    const createdAt: Date = new Date('2026-12-14T12:00:00Z');
    const row: AssistantMessage = {
        id: 'turn-1',
        conversationId: 'conversation-1',
        companyId: 'company-1',
        role: 'vera',
        mode: 'ai',
        status: 'done',
        text: QUESTION,
        toolsUsed: ['transaction_create'],
        sent: null,
        payload: null,
        createdAt,
        updatedAt: createdAt
    };
    const confirmed: boolean = status === 'confirmed';
    const action: AssistantPendingAction = {
        id: 'action-1',
        companyId: row.companyId,
        userId: 'user-1',
        turnId: row.id,
        conversationId: row.conversationId,
        tool: 'transaction_create',
        status,
        summary: QUESTION,
        actionHash: 'hash',
        stateHash: 'state',
        payload: { ...EXPENSE, ...(confirmed ? { reference: 'tx-1' } : {}) },
        resultText: confirmed ? RESULT : null,
        createdAt,
        updatedAt: createdAt,
        resolvedAt: confirmed ? createdAt : null,
        expiresAt
    };
    return build(true, row, [action], activeIds, locale);
}

describe('gasto ao reabrir a conversa', () => {
    it('gasto desfeito mantém valor e data sem oferecer outro desfazer', async () => {
        const [message] = (await history('confirmed', []).current()).messages;
        expect(message?.action).toMatchObject({
            status: 'undone',
            reference: null,
            resultText: null,
            expense: { ...EXPENSE, currency: 'BRL' }
        });
        expect(message?.text).toBe('');
    });

    it('gasto confirmado preserva o resultado e a referência para desfazer mesmo após o prazo da proposta', async () => {
        const [message] = (await history('confirmed', ['tx-1'], new Date(0)).current()).messages;
        expect(message?.action).toMatchObject({
            status: 'confirmed',
            reference: 'tx-1',
            resultText: 'Lançado: R$ 45,00 em Ifood, 13/12/2026.',
            expense: { ...EXPENSE, currency: 'BRL' }
        });
        expect(message?.text).toBe('');
    });

    it('a pergunta de confirmação aparece só no cartão de gasto aberto', async () => {
        const [message] = (await history('open', []).current()).messages;
        expect(message?.action).toMatchObject({ status: 'open', summary: 'Lançar R$ 45,00 em Ifood, 13/12/2026, na conta Dinheiro?' });
        expect(message?.text).toBe('Confira os dados do gasto.');
    });

    it('proposta expirada não volta a pedir confirmação', async () => {
        const [message] = (await history('open', [], new Date(0)).current()).messages;
        expect(message?.action).toMatchObject({ status: 'expired', reference: null });
        expect(message?.text).toBe('');
    });
});

it('ao reabrir em inglês usa o dia original tanto na proposta quanto no resultado confirmado', async () => {
    const [open] = (await history('open', [], undefined, 'en').current()).messages;
    const [confirmed] = (await history('confirmed', ['tx-1'], new Date(0), 'en').current()).messages;
    expect(open?.action?.summary).toBe('Log R$45.00 for Ifood, 12/13/2026, in the Cash account?');
    expect(confirmed?.action?.resultText).toBe('Logged: R$45.00 for Ifood, 12/13/2026.');
});

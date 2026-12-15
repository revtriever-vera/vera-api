import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { TransactionReaderService } from '../../transactions/services/transaction-reader.service';
import { actionHashOf, stateHashOf } from '../domain/action-hash';
import { ActionExpiredError, ActionNotFoundError, ActionResolvedError } from '../domain/assistant-chat.errors';
import { ACTION_STATUSES, AssistantPendingAction } from '../domain/assistant-chat.types';
import { AssistantPendingActionDomain } from '../domain/assistant-pending-action.domain';
import type { ActionSummaryView } from '../validation/assistant-chat.schemas';
import { AssistantActionExecutorPort } from './assistant-action-executor.port';
import { ConfirmationStaleError } from './assistant-action.errors';
import { AssistantActionRegistry } from './assistant-action.registry';
import { AssistantActionService } from './assistant-action.service';
import { AssistantChatLogService } from './assistant-chat-log.service';

const PAYLOAD: { name: string } = { name: 'Viagem' };

function actionOf(overrides: Partial<AssistantPendingAction> = {}): AssistantPendingAction {
    return {
        id: 'action-1',
        companyId: 'company-1',
        userId: 'user-1',
        conversationId: 'conversation-1',
        turnId: 'turn-1',
        tool: 'goal_create',
        summary: 'Criar o objetivo Viagem.',
        payload: PAYLOAD,
        actionHash: actionHashOf('goal_create', PAYLOAD),
        stateHash: stateHashOf('state-1'),
        status: ACTION_STATUSES.open,
        resultText: null,
        expiresAt: new Date(Date.now() + 60_000),
        resolvedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides
    };
}

interface Built {
    readonly service: AssistantActionService;
    readonly claim: ReturnType<typeof vi.fn>;
    readonly close: ReturnType<typeof vi.fn>;
    readonly execute: ReturnType<typeof vi.fn>;
    readonly recordResult: ReturnType<typeof vi.fn>;
    readonly preview: ReturnType<typeof vi.fn>;
    readonly activeIds: ReturnType<typeof vi.fn>;
}

function build(
    action: AssistantPendingAction | null,
    state: string = 'state-1',
    claimed: boolean = true,
    always: boolean | null = null,
    locale: 'pt-BR' | 'en' = 'pt-BR'
): Built {
    const claim: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(claimed ? action : null);
    const close: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(true);
    const execute: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue({ text: 'Objetivo criado: Viagem.', reference: null });
    const preview: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(null);
    const recordResult: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const executor: AssistantActionExecutorPort = {
        tool: 'goal_create',
        stateOf: vi.fn().mockResolvedValue(state),
        execute,
        candidates: vi.fn().mockResolvedValue([]),
        alwaysOf: vi.fn().mockReturnValue(always),
        preview
    };
    const activeIds: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(new Set<string>());
    const service: AssistantActionService = new AssistantActionService(
        {
            findOfUser: vi.fn().mockResolvedValue(action),
            claim,
            close,
            recordResult
        } as unknown as AssistantPendingActionDomain,
        { executorFor: vi.fn().mockReturnValue(executor) } as unknown as AssistantActionRegistry,
        { get: vi.fn().mockReturnValue({ userId: 'user-1', locale }) } as unknown as AppContext,
        { actionConfirmed: vi.fn(), actionStale: vi.fn() } as unknown as AssistantChatLogService,
        { activeIds } as unknown as TransactionReaderService
    );
    return { service, claim, close, execute, recordResult, preview, activeIds };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('AssistantActionService', () => {
    it('confere os gastos confirmados em lote sem confundir referências de importação', async () => {
        const removed: AssistantPendingAction = actionOf({
            status: 'confirmed',
            tool: 'transaction_create',
            payload: { reference: 'removed' }
        });
        const active: AssistantPendingAction = { ...removed, turnId: 'turn-2', payload: { reference: 'active' } };
        const imported: AssistantPendingAction = {
            ...removed,
            turnId: 'turn-3',
            tool: 'investment_import',
            payload: { reference: 'import' }
        };
        const built: Built = build(removed);
        built.activeIds.mockResolvedValue(new Set(['active']));
        const summaries: ReadonlyMap<string, ActionSummaryView> = await built.service.currentByTurn([removed, active, imported]);

        expect(built.activeIds).toHaveBeenCalledExactlyOnceWith(['removed', 'active']);
        expect(summaries.get(removed.turnId)).toMatchObject({ status: 'undone', reference: null });
        expect(summaries.get(active.turnId)).toMatchObject({ status: 'confirmed', reference: 'active' });
        expect(summaries.get(imported.turnId)).toMatchObject({ status: 'confirmed', reference: 'import', expense: null });
        expect(await built.service.view(removed.id)).toMatchObject({ status: 'undone', reference: null, candidates: [] });
    });

    it('o sim executa uma vez, com o payload guardado, e devolve o texto do que foi feito', async () => {
        const built: Built = build(actionOf());

        const confirmed = await built.service.confirm('action-1', {});

        expect(built.execute).toHaveBeenCalledTimes(1);
        expect(built.execute).toHaveBeenCalledWith(PAYLOAD, {});
        expect(confirmed).toMatchObject({ status: 'confirmed', resultText: 'Objetivo criado: Viagem.' });
    });

    it('confirma em inglês com a data civil do gasto', async () => {
        const payload = { amountMinor: 4500, date: '2026-12-13', description: 'Ifood' };
        const action: AssistantPendingAction = actionOf({
            tool: 'transaction_create',
            payload,
            actionHash: actionHashOf('transaction_create', payload)
        });
        const built: Built = build(action, 'state-1', true, null, 'en');
        built.execute.mockResolvedValue({ text: 'Logged yesterday.', reference: 'tx-1' });
        expect(await built.service.confirm(action.id, {})).toMatchObject({
            status: 'confirmed',
            resultText: 'Logged: R$45.00 for Ifood, 12/13/2026.'
        });
    });

    it('a referência do que foi criado entra no payload guardado e na resposta', async () => {
        const built: Built = build(actionOf());
        built.execute.mockResolvedValue({ text: 'Importação confirmada: 12 operações.', reference: 'import-1' });

        const confirmed = await built.service.confirm('action-1', {});

        expect(confirmed).toMatchObject({ resultText: 'Importação confirmada: 12 operações.', reference: 'import-1' });
        expect(built.recordResult).toHaveBeenCalledWith('action-1', 'Importação confirmada: 12 operações.', {
            ...PAYLOAD,
            reference: 'import-1'
        });
    });

    it('a visão da ação aberta traz a prévia que o executor monta; a vencida, não', async () => {
        const built: Built = build(actionOf());
        built.preview.mockResolvedValue({ previewId: 'preview-1' });

        expect(await built.service.view('action-1')).toMatchObject({ importPreview: { previewId: 'preview-1' } });

        const lapsed: Built = build(actionOf({ expiresAt: new Date(Date.now() - 1) }));
        expect(await lapsed.service.view('action-1')).toMatchObject({ importPreview: null, candidates: [] });
        expect(lapsed.preview).not.toHaveBeenCalled();
    });

    it('a visão traz o always do executor: o proposto na categorização, null nas outras', async () => {
        expect(await build(actionOf(), 'state-1', true, true).service.view('action-1')).toMatchObject({ always: true });
        expect(await build(actionOf(), 'state-1', true, false).service.view('action-1')).toMatchObject({ always: false });
        expect(await build(actionOf()).service.view('action-1')).toMatchObject({ always: null });
    });

    it('o always do corpo segue para o executor na categorização', async () => {
        const built: Built = build(actionOf(), 'state-1', true, true);

        await built.service.confirm('action-1', { always: false });

        expect(built.execute).toHaveBeenCalledWith(PAYLOAD, { always: false });
    });

    it('always em ação que não é de categorização: 422 e nada executa', async () => {
        const built: Built = build(actionOf());

        await expect(built.service.confirm('action-1', { always: true })).rejects.toMatchObject({
            code: 'assistant.action_always_not_applicable',
            status: 422
        });
        expect(built.claim).not.toHaveBeenCalled();
        expect(built.execute).not.toHaveBeenCalled();
    });

    it('estado mudou: 409 assistant.confirmation_stale, nada executa e a ação fica stale', async () => {
        const built: Built = build(actionOf(), 'state-2');

        await expect(built.service.confirm('action-1', {})).rejects.toBeInstanceOf(ConfirmationStaleError);

        expect(built.execute).not.toHaveBeenCalled();
        expect(built.close).toHaveBeenCalledWith('action-1', ACTION_STATUSES.stale, expect.any(Date));
    });

    it('payload adulterado no banco (hash da ação não bate) não executa', async () => {
        const built: Built = build(actionOf({ actionHash: actionHashOf('goal_create', { name: 'Outro' }) }));

        await expect(built.service.confirm('action-1', {})).rejects.toBeInstanceOf(ConfirmationStaleError);

        expect(built.execute).not.toHaveBeenCalled();
    });

    it('perde a corrida do sim: o claim não devolve linha e a execução não acontece', async () => {
        const built: Built = build(actionOf(), 'state-1', false);

        await expect(built.service.confirm('action-1', {})).rejects.toBeInstanceOf(ActionResolvedError);

        expect(built.execute).not.toHaveBeenCalled();
    });

    it('a execução que vê o estado mudar marca a ação como stale', async () => {
        const built: Built = build(actionOf());
        built.execute.mockRejectedValue(new ConfirmationStaleError());

        await expect(built.service.confirm('action-1', {})).rejects.toBeInstanceOf(ConfirmationStaleError);

        expect(built.close).toHaveBeenCalledWith('action-1', ACTION_STATUSES.stale, expect.any(Date));
    });

    it('ação já resolvida, vencida ou de outra pessoa não confirma', async () => {
        await expect(build(actionOf({ status: ACTION_STATUSES.confirmed })).service.confirm('action-1', {})).rejects.toBeInstanceOf(
            ActionResolvedError
        );
        await expect(build(actionOf({ expiresAt: new Date(Date.now() - 1) })).service.confirm('action-1', {})).rejects.toBeInstanceOf(
            ActionExpiredError
        );
        await expect(build(null).service.confirm('action-1', {})).rejects.toBeInstanceOf(ActionNotFoundError);
    });

    it('cancelar fecha a ação sem executar, e cancelar duas vezes dá 409', async () => {
        const built: Built = build(actionOf());

        expect(await built.service.cancel('action-1')).toMatchObject({ status: 'canceled' });
        expect(built.execute).not.toHaveBeenCalled();
        built.close.mockResolvedValue(false);
        await expect(built.service.cancel('action-1')).rejects.toBeInstanceOf(ActionResolvedError);
    });
});

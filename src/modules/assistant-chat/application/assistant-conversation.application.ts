import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { LlmAvailabilityService } from '../../../core/llm/services/llm-availability.service';
import { TurnNotFoundError } from '../domain/assistant-chat.errors';
import {
    ACCESS_STATES,
    AccessState,
    AssistantConversation,
    AssistantMessage,
    AssistantPendingAction,
    CONVERSATION_KINDS,
    CURRENT_MESSAGES_LIMIT,
    MESSAGE_STATUSES,
    RETENTION_DAYS,
    TurnMode
} from '../domain/assistant-chat.types';
import { actionSummaryOf } from '../domain/action-view';
import { AssistantConversationDomain } from '../domain/assistant-conversation.domain';
import { AssistantMessageDomain } from '../domain/assistant-message.domain';
import {
    accessOf,
    failureOf,
    lastScriptedIdOf,
    retentionCutoffOf,
    scriptedMessageOf,
    sentAvailableOf,
    splitNotice,
    toolsOf
} from '../domain/turn-view';
import { AssistantActionService } from '../services/assistant-action.service';
import { AssistantAccessService } from '../services/assistant-access.service';
import { AssistantChatLogService } from '../services/assistant-chat-log.service';
import { AssistantTurnExpiry } from '../services/assistant-turn.expiry';
import { ActionSummaryView, ActionView, ConfirmActionBody, ConversationView } from '../validation/assistant-chat.schemas';

type MessageView = ConversationView['messages'][number];

@Injectable()
export class AssistantConversationApplication {
    public constructor(
        private readonly conversations: AssistantConversationDomain,
        private readonly messages: AssistantMessageDomain,
        private readonly actionRunner: AssistantActionService,
        private readonly access: AssistantAccessService,
        private readonly expiry: AssistantTurnExpiry,
        private readonly context: AppContext,
        private readonly logs: AssistantChatLogService,
        private readonly availability: LlmAvailabilityService
    ) {}

    public async current(): Promise<ConversationView> {
        const mode: TurnMode = await this.access.modeOf();
        const usage: ConversationView['usage'] = await this.access.usageOf(mode);
        const enabled: boolean = await this.availability.enabled();
        const conversation: AssistantConversation | null = await this.conversations.latestOfUser(this.userId());
        if (conversation === null) {
            return { conversationId: null, messages: [], usage, enabled };
        }
        const rows: AssistantMessage[] = await this.messages.latestOf(conversation.id, CURRENT_MESSAGES_LIMIT);
        const settled: AssistantMessage[] = await Promise.all(rows.map(async (row: AssistantMessage) => this.expiry.settled(row)));
        const lock: AccessState = await this.lockFor(settled);
        const pending: Map<string, AssistantPendingAction> = await this.pendingOf(settled);
        const lastScripted: string | null = lastScriptedIdOf(settled);
        return {
            conversationId: conversation.id,
            messages: settled.map((row: AssistantMessage): MessageView => this.viewOf(row, lock, pending.get(row.id), lastScripted)),
            usage,
            enabled
        };
    }

    private async lockFor(rows: readonly AssistantMessage[]): Promise<AccessState> {
        const locked: boolean = rows.some(
            (row: AssistantMessage): boolean => accessOf(row, ACCESS_STATES.premiumRequired) !== ACCESS_STATES.ok
        );
        return locked ? this.access.lockOf() : ACCESS_STATES.ok;
    }

    private async pendingOf(rows: readonly AssistantMessage[]): Promise<Map<string, AssistantPendingAction>> {
        const actions: AssistantPendingAction[] = await this.messages.actionsOfTurns(rows.map((row: AssistantMessage): string => row.id));
        return new Map<string, AssistantPendingAction>(
            actions.map((action: AssistantPendingAction): [string, AssistantPendingAction] => [action.turnId, action])
        );
    }

    public async action(actionId: string): Promise<ActionView> {
        return this.actionRunner.view(actionId);
    }

    public async confirmAction(actionId: string, body: ConfirmActionBody): Promise<ActionSummaryView> {
        return this.actionRunner.confirm(actionId, body);
    }

    public async cancelAction(actionId: string): Promise<ActionSummaryView> {
        return this.actionRunner.cancel(actionId);
    }

    public async remove(conversationId: string): Promise<void> {
        const owned: AssistantConversation | null = await this.conversations.findOfUser(conversationId, this.userId());
        if (owned === null) {
            throw new TurnNotFoundError();
        }
        if (owned.kind === CONVERSATION_KINDS.onboarding) {
            await this.messages.eraseUnscriptedOf(owned.id);
            return;
        }
        await this.conversations.erase(owned.id);
    }

    public async purgeExpired(): Promise<number> {
        const cutoff: Date = retentionCutoffOf(new Date(), RETENTION_DAYS);
        const conversations: number = await this.conversations.purgeIdleBefore(cutoff);
        const messages: number = await this.messages.purgeBefore(cutoff);
        this.logs.retention(conversations, messages);
        return conversations + messages;
    }

    private viewOf(
        row: AssistantMessage,
        lock: AccessState,
        action: AssistantPendingAction | undefined,
        lastScripted: string | null
    ): MessageView {
        const scripted: { readonly text: string; readonly payload: Record<string, unknown> | null } = scriptedMessageOf(
            row,
            row.id === lastScripted
        );
        const split: { text: string; notice: string | null } = splitNotice(scripted.text);
        const done: boolean = row.status === MESSAGE_STATUSES.done;
        return {
            id: row.id,
            role: row.role as MessageView['role'],
            text: split.text,
            status: row.status as MessageView['status'],
            ...failureOf(row),
            toolsUsed: toolsOf(row),
            access: accessOf(row, lock),
            sentAvailable: sentAvailableOf(row),
            notice: done ? split.notice : null,
            action: action === undefined ? null : actionSummaryOf(action, new Date()),
            payload: scripted.payload,
            createdAt: row.createdAt.toISOString()
        };
    }

    private userId(): string {
        const userId: string | undefined = this.context.get().userId;
        if (userId === undefined) {
            throw new TurnNotFoundError();
        }
        return userId;
    }
}

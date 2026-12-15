import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { EXPENSE_INTRO } from '../domain/action.i18n';
import {
    ACTION_STATUSES,
    AssistantMessage,
    AssistantPendingAction,
    EXPENSE_TOOL,
    MESSAGE_ROLES,
    MESSAGE_STATUSES
} from '../domain/assistant-chat.types';
import { AssistantMessageDomain } from '../domain/assistant-message.domain';
import type { ActionSummaryView } from '../validation/assistant-chat.schemas';
import { AssistantActionService } from './assistant-action.service';
import { AssistantTurnExpiry } from './assistant-turn.expiry';

export type ReadTurn = AssistantMessage & { readonly action: ActionSummaryView | null };

@Injectable()
export class AssistantTurnReader {
    public constructor(
        private readonly messages: AssistantMessageDomain,
        private readonly expiry: AssistantTurnExpiry,
        private readonly actions: AssistantActionService,
        private readonly context: AppContext
    ) {}

    public async read(rows: readonly AssistantMessage[]): Promise<ReadTurn[]> {
        const settled: AssistantMessage[] = await Promise.all(rows.map((row: AssistantMessage) => this.expiry.settled(row)));
        const ids: string[] = settled
            .filter((row: AssistantMessage): boolean => row.status === MESSAGE_STATUSES.done && row.role === MESSAGE_ROLES.vera)
            .map((row: AssistantMessage): string => row.id);
        const pending: AssistantPendingAction[] = ids.length === 0 ? [] : await this.messages.actionsOfTurns(ids);
        const summaries: ReadonlyMap<string, ActionSummaryView> = await this.actions.currentByTurn(pending);
        return settled.map((row: AssistantMessage): ReadTurn => {
            const action: ActionSummaryView | null = summaries.get(row.id) ?? null;
            return { ...row, text: this.textOf(row, action), action };
        });
    }

    private textOf(row: AssistantMessage, action: ActionSummaryView | null): string {
        if (action?.tool !== EXPENSE_TOOL) {
            return row.text;
        }
        return action.status === ACTION_STATUSES.open ? EXPENSE_INTRO[this.context.get().locale] : '';
    }
}

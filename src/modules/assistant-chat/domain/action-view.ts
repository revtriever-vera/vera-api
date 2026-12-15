import { ACTION_STATUSES, ActionStatus, AssistantPendingAction, EXPENSE_TOOL } from './assistant-chat.types';
import { actionExpenseSchema, type ActionSummaryView } from '../validation/assistant-chat.schemas';

export function statusOf(action: Pick<AssistantPendingAction, 'status' | 'expiresAt'>, now: Date): ActionStatus {
    const lapsed: boolean = action.status === ACTION_STATUSES.open && action.expiresAt.getTime() <= now.getTime();
    return lapsed ? ACTION_STATUSES.expired : (action.status as ActionStatus);
}

function referenceOf(payload: unknown): string | null {
    const reference: unknown = typeof payload === 'object' && payload !== null && 'reference' in payload ? payload.reference : null;
    return typeof reference === 'string' ? reference : null;
}

function expenseOf(action: AssistantPendingAction): ActionSummaryView['expense'] {
    if (action.tool !== EXPENSE_TOOL || typeof action.payload !== 'object' || action.payload === null || Array.isArray(action.payload)) {
        return null;
    }
    const parsed: ReturnType<typeof actionExpenseSchema.safeParse> = actionExpenseSchema.safeParse({ ...action.payload, currency: 'BRL' });
    return parsed.success ? parsed.data : null;
}

export function confirmedExpenseId(action: ActionSummaryView): string | null {
    return action.tool === EXPENSE_TOOL && action.status === ACTION_STATUSES.confirmed ? action.reference : null;
}

export function currentActionOf(action: ActionSummaryView, activeIds: ReadonlySet<string>): ActionSummaryView {
    const id: string | null = confirmedExpenseId(action);
    if (id !== null && !activeIds.has(id)) {
        return { ...action, status: ACTION_STATUSES.undone, reference: null, resultText: null };
    }
    return action;
}

export function actionSummaryOf(action: AssistantPendingAction, now: Date): ActionSummaryView {
    return {
        id: action.id,
        tool: action.tool,
        summary: action.summary,
        status: statusOf(action, now),
        expiresAt: action.expiresAt.toISOString(),
        expense: expenseOf(action),
        resultText: action.resultText,
        reference: referenceOf(action.payload)
    };
}

import { AppLocale } from '../../../shared/i18n/locale';
import { expenseCardText } from '../../transactions/services/expense-card-text';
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

function categoryOf(payload: unknown): string | null {
    return typeof payload === 'object' && payload !== null && 'categoryLabel' in payload && typeof payload.categoryLabel === 'string'
        ? payload.categoryLabel
        : null;
}

export function actionSummaryOf(action: AssistantPendingAction, now: Date, locale: AppLocale): ActionSummaryView {
    const expense: ActionSummaryView['expense'] = expenseOf(action);
    const text: ReturnType<typeof expenseCardText> | null =
        expense === null ? null : expenseCardText({ ...expense, categoryLabel: categoryOf(action.payload) }, locale);
    const reference: string | null = referenceOf(action.payload);
    return {
        id: action.id,
        tool: action.tool,
        summary: text?.summary ?? action.summary,
        status: statusOf(action, now),
        expiresAt: action.expiresAt.toISOString(),
        expense,
        resultText: reference !== null && action.resultText !== null && text !== null ? text.resultText : action.resultText,
        reference
    };
}

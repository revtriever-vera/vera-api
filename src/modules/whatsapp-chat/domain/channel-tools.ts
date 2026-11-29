import { PENDING_KINDS, PendingKind } from './whatsapp-chat.types';

export const WHATSAPP_CHANNEL_TOOLS: ReadonlySet<string> = new Set([
    'spending_month_summary',
    'spending_by_category',
    'spending_cuts',
    'recurring_overview',
    'list_categories',
    'portfolio_overview',
    'net_worth_overview',
    'contribution_suggestion',
    'goals_overview',
    'study_search',
    'study_for_me',
    'calendar_list_events',
    'calendar_create_event',
    'reminder_list',
    'reminder_create',
    'reminder_cancel',
    'transaction_create'
]);

const PENDING_KIND_BY_TOOL: ReadonlyMap<string, PendingKind> = new Map<string, PendingKind>([
    ['calendar_create_event', PENDING_KINDS.calendarCreate],
    ['reminder_create', PENDING_KINDS.reminderCreate],
    ['reminder_cancel', PENDING_KINDS.reminderDelete],
    ['transaction_create', PENDING_KINDS.transactionCreate]
]);

export function pendingKindOfTool(tool: string): PendingKind | null {
    return PENDING_KIND_BY_TOOL.get(tool) ?? null;
}

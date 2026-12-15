import type { StatementImported } from '../../../../statement-import/services/statement-file-intake.service';
import type { PendingItem } from '../script.types';

export const SPENDING_STEPS = {
    spendPath: 'spendPath',
    pluggySecret: 'pluggySecret',
    pluggyWidget: 'pluggyWidget',
    pluggyRange: 'pluggyRange',
    statementBank: 'statementBank',
    statement: 'statement',
    goal: 'goal'
} as const;
export type SpendingStep = (typeof SPENDING_STEPS)[keyof typeof SPENDING_STEPS];

export const SPEND_PATHS = ['pluggy', 'statement', 'later'] as const;
export type SpendPath = (typeof SPEND_PATHS)[number];

export const BANKS = [
    { id: 'nubank', label: 'Nubank' },
    { id: 'itau', label: 'Itaú' },
    { id: 'bradesco', label: 'Bradesco' },
    { id: 'bb', label: 'Banco do Brasil' },
    { id: 'caixa', label: 'Caixa' },
    { id: 'santander', label: 'Santander' },
    { id: 'interbank', label: 'Inter' },
    { id: 'c6bank', label: 'C6 Bank' },
    { id: 'pagbank', label: 'PagBank' },
    { id: 'otherbank', label: 'Outro banco' }
] as const;
export type BankId = (typeof BANKS)[number]['id'];
export const BANK_IDS = [
    'nubank',
    'itau',
    'bradesco',
    'bb',
    'caixa',
    'santander',
    'interbank',
    'c6bank',
    'pagbank',
    'otherbank'
] as const satisfies readonly BankId[];
export const OTHER_BANK: BankId = 'otherbank';

export const GOAL_CHOICES_BPS = [1000, 2000, 3000] as const;
export type GoalBps = (typeof GOAL_CHOICES_BPS)[number];

export const MAX_INCOME_MINOR = 1_000_000_000_000;

export interface SpendingReview {
    readonly previewId: string;
    readonly transactions: number;
    readonly suggestedAccountId: string | null;
}

export interface SpendingConsent {
    readonly sha256: string;
    readonly step: string;
}

export interface SpendingScriptState {
    readonly bank: BankId | null;
    readonly connections: number;
    readonly uncategorized: number;
    readonly review: SpendingReview | null;
    readonly consent: SpendingConsent | null;
}

export const INITIAL_SPENDING_STATE: SpendingScriptState = {
    bank: null,
    connections: 0,
    uncategorized: 0,
    review: null,
    consent: null
};

export type SpendingAction =
    | { readonly type: 'SPEND_PATH'; readonly path: SpendPath }
    | { readonly type: 'PICK_BANK'; readonly bank: BankId }
    | { readonly type: 'CREDENTIALS_SAVED'; readonly saved?: boolean }
    | { readonly type: 'PLUGGY_CONNECTED'; readonly connections?: number }
    | { readonly type: 'CONFIRM_STATEMENT'; readonly stale?: boolean; readonly saved?: StatementImported }
    | { readonly type: 'REVIEW_UNCATEGORIZED'; readonly now: boolean }
    | { readonly type: 'GOAL'; readonly goalBps: GoalBps | null; readonly incomeMinor: number | null };

export type SpendingEffect = { readonly type: 'savingsGoal'; readonly goalBps: GoalBps | null; readonly incomeMinor: number | null };

export const SPENDING_PENDING = {
    transactions: { key: 'spending.transactions', label: 'Gastos: trazer as transações' },
    statement: { key: 'spending.statement', label: 'Gastos: mandar o extrato do banco' },
    statementFormat: { key: 'spending.statementFormat', label: 'Gastos: mandar o extrato em OFX ou CSV' }
} as const satisfies Record<string, PendingItem>;

export const UNCATEGORIZED_PENDING_KEY: string = 'spending.uncategorized';

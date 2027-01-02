import type { Selectable } from 'kysely';
import type { SpendingMonthConfirmations } from '../../../core/database/generated/database.types';

export type ConfirmationRow = Selectable<SpendingMonthConfirmations>;
export type MonthConfirmation = Pick<ConfirmationRow, 'confirmed' | 'revision'>;
export type StoredConfirmation = Pick<ConfirmationRow, 'month' | 'confirmed' | 'revision' | 'updatedAt'>;

export interface ConfirmationState extends MonthConfirmation {
    readonly awaitingUpload: boolean;
}

export interface ConfirmationChange {
    readonly month: string;
    readonly confirmed: boolean;
    readonly expectedRevision: string | null;
}

export interface ConfirmationResult extends MonthConfirmation {
    readonly month: string;
    readonly previousConfirmed: boolean;
    readonly outcome: 'changed' | 'unchanged' | 'conflict';
}

export interface MonthCoverage extends MonthConfirmation {
    readonly complete: boolean;
    readonly incompleteAccountIds: readonly string[];
}

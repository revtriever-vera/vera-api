import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { MonthConfirmationsRepository } from '../repositories/month-confirmations.repository';
import { confirmationState } from './month-coverage';
import { ConfirmationChange, ConfirmationResult, ConfirmationRow, MonthConfirmation, StoredConfirmation } from './month-coverage.types';

@Injectable()
export class MonthConfirmationDomain {
    public constructor(private readonly confirmations: MonthConfirmationsRepository) {}

    public async current(month: string): Promise<StoredConfirmation | null> {
        return this.confirmations.findOne({ month });
    }

    @UsingTransaction()
    public async change(input: ConfirmationChange, latestUndo: Date | null): Promise<ConfirmationResult> {
        const current: ConfirmationRow = await this.confirmations.lock(input.month);
        const { month, revision }: ConfirmationRow = current;
        const confirmed: boolean = confirmationState(current, latestUndo).confirmed;
        if (confirmed === input.confirmed) {
            return { month, confirmed, revision, previousConfirmed: confirmed, outcome: 'unchanged' };
        }
        if (revision !== input.expectedRevision) {
            return { month, confirmed, revision, previousConfirmed: confirmed, outcome: 'conflict' };
        }
        const next: MonthConfirmation = await this.confirmations.change(current.id, input.confirmed);
        return { month, ...next, previousConfirmed: confirmed, outcome: 'changed' };
    }

    public async confirmedMonths(): Promise<StoredConfirmation[]> {
        return this.confirmations.confirmedMonths();
    }
}

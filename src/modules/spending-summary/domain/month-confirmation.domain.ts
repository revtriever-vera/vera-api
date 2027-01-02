import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { MonthConfirmationsRepository } from '../repositories/month-confirmations.repository';
import { ConfirmationChange, ConfirmationResult, ConfirmationRow, MonthConfirmation } from './month-coverage.types';

@Injectable()
export class MonthConfirmationDomain {
    public constructor(private readonly confirmations: MonthConfirmationsRepository) {}

    public async current(month: string): Promise<MonthConfirmation> {
        const row: ConfirmationRow | null = await this.confirmations.findOne({ month });
        return { confirmed: row?.confirmed ?? false, revision: row?.revision ?? null };
    }

    @UsingTransaction()
    public async change(input: ConfirmationChange): Promise<ConfirmationResult> {
        const current: ConfirmationRow = await this.confirmations.lock(input.month);
        const { month, confirmed, revision }: ConfirmationRow = current;
        if (confirmed === input.confirmed) {
            return { month, confirmed, revision, previousConfirmed: confirmed, outcome: 'unchanged' };
        }
        if (revision !== input.expectedRevision) {
            return { month, confirmed, revision, previousConfirmed: confirmed, outcome: 'conflict' };
        }
        const next: MonthConfirmation = await this.confirmations.change(current.id, input.confirmed);
        return { month, ...next, previousConfirmed: confirmed, outcome: 'changed' };
    }

    public async confirmedMonths(): Promise<string[]> {
        return this.confirmations.confirmedMonths();
    }
}

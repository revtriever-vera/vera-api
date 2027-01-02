import { Injectable } from '@nestjs/common';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { TransactionImportService } from '../../transactions/services/transaction-import.service';
import { MonthConfirmationDomain } from '../domain/month-confirmation.domain';
import { confirmationState } from '../domain/month-coverage';
import { StoredConfirmation } from '../domain/month-coverage.types';

@Injectable()
export class MonthConfirmationsAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'spending_month_confirmations';

    public constructor(
        private readonly confirmations: MonthConfirmationDomain,
        private readonly imports: TransactionImportService
    ) {
        super();
    }

    public async exportAll(): Promise<string[]> {
        const rows: StoredConfirmation[] = await this.confirmations.confirmedMonths();
        const undos: Record<string, Date | null> = await this.imports.latestUndos(rows.map((row: StoredConfirmation): string => row.month));
        return rows
            .filter((row: StoredConfirmation): boolean => confirmationState(row, undos[row.month] ?? null).confirmed)
            .map((row: StoredConfirmation): string => row.month);
    }
}

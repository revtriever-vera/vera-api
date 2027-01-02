import { Injectable } from '@nestjs/common';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { MonthConfirmationDomain } from '../domain/month-confirmation.domain';

@Injectable()
export class MonthConfirmationsAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'spending_month_confirmations';

    public constructor(private readonly confirmations: MonthConfirmationDomain) {
        super();
    }

    public async exportAll(): Promise<string[]> {
        return this.confirmations.confirmedMonths();
    }
}

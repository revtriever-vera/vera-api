import { Injectable } from '@nestjs/common';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { SpendingSettingsView } from '../domain/spending-summary.types';
import { SpendingSettingsReaderService } from '../services/spending-settings-reader.service';
import { SettingsChange, SpendingSettingsWriterService } from '../services/spending-settings-writer.service';

type SettingsResponse = SpendingSettingsView & { readonly timezone: string };

@Injectable()
export class SettingsApplication {
    public constructor(
        private readonly reader: SpendingSettingsReaderService,
        private readonly writer: SpendingSettingsWriterService,
        private readonly timezones: CompanyTimezoneService
    ) {}

    public async get(): Promise<SettingsResponse> {
        return { ...(await this.reader.get()), timezone: await this.timezones.timezoneOfCompany() };
    }

    public async update(change: SettingsChange): Promise<SettingsResponse> {
        const timezone: string = await this.timezones.timezoneOfCompany();
        return { ...(await this.writer.update(change)), timezone };
    }
}

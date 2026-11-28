import { Injectable } from '@nestjs/common';
import { SettingsChange, SpendingSettingsDomain, toSettingsView } from '../domain/spending-settings.domain';
import { SpendingSettingsView } from '../domain/spending-summary.types';
import { SpendingSummaryLogService } from './spending-summary-log.service';

export type { SettingsChange };

@Injectable()
export class SpendingSettingsWriterService {
    public constructor(
        private readonly settings: SpendingSettingsDomain,
        private readonly logs: SpendingSummaryLogService
    ) {}

    public async update(change: SettingsChange): Promise<SpendingSettingsView> {
        const view: SpendingSettingsView = toSettingsView(await this.settings.update(change));
        this.logs.settingsUpdated(view.incomeMode);
        return view;
    }
}

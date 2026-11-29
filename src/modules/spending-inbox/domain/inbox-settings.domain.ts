import { Injectable } from '@nestjs/common';
import { InboxSettingsRepository } from '../repositories/inbox-settings.repository';
import { InboxSettingsRow, SettingsChange } from './spending-inbox.types';

@Injectable()
export class InboxSettingsDomain {
    public constructor(private readonly settings: InboxSettingsRepository) {}

    public async current(): Promise<InboxSettingsRow | null> {
        return this.settings.findOfCompany();
    }

    public async readsAttachmentsWithModel(): Promise<boolean> {
        return (await this.settings.findOfCompany())?.readAttachmentsWithModel === true;
    }

    public async save(change: SettingsChange): Promise<InboxSettingsRow> {
        return this.settings.save(change);
    }
}

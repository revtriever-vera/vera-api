import { Injectable } from '@nestjs/common';
import { SpendingSettingsView } from '../domain/spending-summary.types';
import { SpendingSettingsReaderService } from '../services/spending-settings-reader.service';
import { SettingsChange, SpendingSettingsWriterService } from '../services/spending-settings-writer.service';

@Injectable()
export class SettingsApplication {
    public constructor(
        private readonly reader: SpendingSettingsReaderService,
        private readonly writer: SpendingSettingsWriterService
    ) {}

    public async get(): Promise<SpendingSettingsView> {
        return this.reader.get();
    }

    public async update(change: SettingsChange): Promise<SpendingSettingsView> {
        return this.writer.update(change);
    }
}

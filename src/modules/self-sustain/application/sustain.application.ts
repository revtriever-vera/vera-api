import { Injectable } from '@nestjs/common';
import { Sustain, SustainReaderService } from '../services/sustain-reader.service';
import { SustainLogService } from '../services/sustain-log.service';
import { SustainResponse } from '../validation/sustain.schemas';

@Injectable()
export class SustainApplication {
    public constructor(
        private readonly reader: SustainReaderService,
        private readonly logs: SustainLogService
    ) {}

    public async get(): Promise<SustainResponse> {
        const sustain: Sustain = await this.reader.read();
        this.logs.computed(sustain);
        return { ...sustain, spending: sustain.spending === null ? null : { ...sustain.spending, months: [...sustain.spending.months] } };
    }
}

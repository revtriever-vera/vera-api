import { Injectable } from '@nestjs/common';
import { assertContribution } from '../domain/sustain.errors';
import { Sustain, SustainReaderService } from '../services/sustain-reader.service';
import { SustainLogService } from '../services/sustain-log.service';
import { SustainProjection, SustainProjectionService } from '../services/sustain-projection.service';
import { SustainResponse } from '../validation/sustain.schemas';

@Injectable()
export class SustainApplication {
    public constructor(
        private readonly reader: SustainReaderService,
        private readonly projections: SustainProjectionService,
        private readonly logs: SustainLogService
    ) {}

    public async get(contributionMinor?: string): Promise<SustainResponse> {
        const simulated: number | null = contributionMinor === undefined ? null : assertContribution(Number(contributionMinor));
        const sustain: Sustain = await this.reader.read();
        const projection: SustainProjection = await this.projections.project(sustain, simulated);
        this.logs.computed(sustain);
        this.logs.projected(projection);
        return {
            ...sustain,
            spending: sustain.spending === null ? null : { ...sustain.spending, months: [...sustain.spending.months] },
            projection
        };
    }
}

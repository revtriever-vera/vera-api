import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { Sustain } from '../domain/sustain.types';

const SELF_SUSTAIN: string = 'self-sustain';

@Injectable()
export class SustainLogService {
    public constructor(private readonly logService: LogService) {}

    public computed(sustain: Sustain): void {
        this.logService.debug({
            message: 'sustain computed',
            identifier: SELF_SUSTAIN,
            meta: {
                state: sustain.state,
                missingQuotes: sustain.portfolio?.missingQuotes ?? null,
                months: sustain.spending?.months.length ?? null,
                incomeState: sustain.income?.state ?? null,
                incomeMonths: sustain.income?.months ?? null
            }
        });
    }
}

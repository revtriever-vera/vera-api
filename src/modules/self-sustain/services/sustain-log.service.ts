import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { SustainProjection } from '../domain/sustain-projection.types';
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

    public projected(projection: SustainProjection): void {
        this.logService.debug({
            message: 'sustain projected',
            identifier: SELF_SUSTAIN,
            meta: { state: projection.state, source: projection.contribution?.source ?? null, months: projection.months }
        });
    }

    public milestoneEvaluated(month: string, outcome: string, milestoneBps: number | null): void {
        this.logService.info({ message: 'sustain milestone evaluated', identifier: SELF_SUSTAIN, meta: { month, outcome, milestoneBps } });
    }

    public contributionSaved(cleared: boolean): void {
        this.logService.info({ message: 'sustain contribution saved', identifier: SELF_SUSTAIN, meta: { cleared } });
    }
}

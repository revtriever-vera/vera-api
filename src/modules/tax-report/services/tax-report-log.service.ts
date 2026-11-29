import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';

const BUILD: string = 'tax-report-build';

export interface BuildLogFields {
    readonly year: number;
    readonly partial: boolean;
    readonly holders: number;
    readonly assets: number;
    readonly verified: number;
    readonly incompleteHistory: number;
    readonly noHistory: number;
    readonly operations: number;
    readonly incomePayers: number;
    readonly durationMs: number;
}

@Injectable()
export class TaxReportLogService {
    public constructor(private readonly logService: LogService) {}

    public built(fields: BuildLogFields): void {
        this.logService.info({ message: 'tax report built', identifier: BUILD, meta: { ...fields } });
    }
}

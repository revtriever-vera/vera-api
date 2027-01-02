import { Injectable } from '@nestjs/common';
import { AssetClassDomain } from '../domain/asset-class.domain';
import { AssetClass, CLASS_ACTIONS } from '../domain/allocation.types';
import { hasEditedTargets } from '../domain/targets';
import { AllocationLogService } from './allocation-log.service';
import { AllocationMetricsService } from './allocation-metrics.service';

export type { AssetClass };

@Injectable()
export class ClassReaderService {
    public constructor(
        private readonly classes: AssetClassDomain,
        private readonly logs: AllocationLogService,
        private readonly metrics: AllocationMetricsService
    ) {}

    public async listForCompany(): Promise<readonly AssetClass[]> {
        const seeded: AssetClass[] = await this.classes.ensureDefaults();
        if (seeded.length > 0) {
            this.logs.defaultsSeeded(seeded.length);
            this.metrics.classAction(CLASS_ACTIONS.seeded, seeded.length);
        }
        return this.classes.listActive();
    }

    public async listEditedForCompany(): Promise<readonly AssetClass[] | null> {
        const existing: AssetClass[] = await this.classes.listActive();
        if (existing.length === 0 || !hasEditedTargets(existing)) {
            return null;
        }
        return existing;
    }
}

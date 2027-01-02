import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { GroupTargetsMustSum100Error } from '../domain/contribution.errors';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetItem, GroupTargetsUndoResult, GroupTargetsWriteResult } from '../domain/group-targets.types';
import { ContributionLogService } from '../services/contribution-log.service';
import { ContributionMetricsService } from '../services/contribution-metrics.service';
import { GroupTargetsService } from '../services/group-targets.service';
import { GroupTargetsReadResponse, GroupTargetsUndoResponse, GroupTargetsWriteResponse } from '../validation/group-targets.schemas';

@Injectable()
export class GroupTargetsApplication {
    public constructor(
        private readonly domain: GroupTargetsDomain,
        private readonly service: GroupTargetsService,
        private readonly logs: ContributionLogService,
        private readonly metrics: ContributionMetricsService
    ) {}

    public async read(): Promise<GroupTargetsReadResponse> {
        return this.service.read();
    }

    @UsingTransaction()
    public async save(targets: readonly GroupTargetItem[]): Promise<GroupTargetsWriteResponse> {
        try {
            const written: GroupTargetsWriteResult = await this.domain.save(targets);
            this.logs.groupTargetsSaved('saved');
            this.metrics.groupTargetsWrite('saved');
            return written;
        } catch (error: unknown) {
            if (error instanceof GroupTargetsMustSum100Error) {
                this.logs.groupTargetsSaved('must_sum_100');
                this.metrics.groupTargetsWrite('must_sum_100');
            }
            throw error;
        }
    }

    @UsingTransaction()
    public async undo(changeId: string): Promise<GroupTargetsUndoResponse> {
        const result: GroupTargetsUndoResult = await this.domain.undo(changeId);
        this.logs.groupTargetsUndone(result.reverted, result.skipped);
        return result;
    }
}

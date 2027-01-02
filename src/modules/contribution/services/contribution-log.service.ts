import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { GroupContributionStatus } from '../domain/group-targets.types';

const SUGGEST: string = 'contribution-suggest';
const GROUP_TARGETS: string = 'contribution-group-targets';
const GROUP_CONTRIBUTION: string = 'contribution-groups';

export type GroupTargetsWriteResultCode = 'saved' | 'must_sum_100';

export type GroupContributionRegisterResultCode =
    | 'registered'
    | 'replayed'
    | 'request_id_conflict'
    | 'already_undone'
    | 'allocations_mismatch'
    | 'missing_split'
    | 'uncertain_balances'
    | 'plan_changed';

export interface SuggestLogFields {
    readonly classesFunded: number;
    readonly assetsFunded: number;
    readonly warnings: number;
    readonly classesUnknown: number;
}

export interface GroupContributionLogFields {
    readonly status: GroupContributionStatus;
    readonly groupsFunded: number;
    readonly blockedCount: number;
    readonly hasAmount: boolean;
}

export interface GroupContributionRegisterLogFields {
    readonly result: GroupContributionRegisterResultCode;
    readonly groupsFunded: number;
}

export interface GroupContributionUndoLogFields {
    readonly revertedCount: number;
    readonly skippedCount: number;
}

@Injectable()
export class ContributionLogService {
    public constructor(private readonly logService: LogService) {}

    public suggested(fields: SuggestLogFields): void {
        this.logService.info({ message: 'contribution suggested', identifier: SUGGEST, meta: { ...fields } });
    }

    public targetsNotSet(): void {
        this.logService.info({
            message: 'contribution refused: class targets not set',
            identifier: SUGGEST,
            meta: { result: 'targets_not_set' }
        });
    }

    public valuesUnknown(): void {
        this.logService.info({
            message: 'contribution refused: every class with a target has an unknown value',
            identifier: SUGGEST,
            meta: { result: 'values_unknown' }
        });
    }

    public groupTargetsSaved(result: GroupTargetsWriteResultCode): void {
        this.logService.info({
            message: 'group targets write completed',
            identifier: GROUP_TARGETS,
            meta: { result }
        });
    }

    public groupTargetsUndone(reverted: boolean, skipped: boolean): void {
        this.logService.info({
            message: 'group targets undo completed',
            identifier: GROUP_TARGETS,
            meta: { reverted, skipped }
        });
    }

    public groupContributionComputed(fields: GroupContributionLogFields): void {
        this.logService.info({
            message: 'group contribution plan computed',
            identifier: GROUP_CONTRIBUTION,
            meta: { ...fields }
        });
    }

    public groupContributionRegistered(fields: GroupContributionRegisterLogFields): void {
        this.logService.info({
            message: 'group contribution register completed',
            identifier: GROUP_CONTRIBUTION,
            meta: { ...fields }
        });
    }

    public groupContributionUndone(fields: GroupContributionUndoLogFields): void {
        this.logService.info({
            message: 'group contribution undo completed',
            identifier: GROUP_CONTRIBUTION,
            meta: { ...fields }
        });
    }
}

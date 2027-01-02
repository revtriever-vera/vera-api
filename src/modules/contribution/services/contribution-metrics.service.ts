import { Injectable } from '@nestjs/common';
import { MetricsService } from '../../../core/observability/metrics.service';
import { GroupContributionStatus } from '../domain/group-targets.types';
import { GroupContributionRegisterResultCode, GroupTargetsWriteResultCode } from './contribution-log.service';

const SUGGESTIONS: string = 'vera_contribution_suggestions_total';
const GROUP_TARGETS_WRITES: string = 'vera_group_targets_writes_total';
const GROUP_CONTRIBUTIONS: string = 'vera_group_contributions_total';
const GROUP_CONTRIBUTION_REGISTERS: string = 'vera_group_contribution_registers_total';
const GROUP_CONTRIBUTION_UNDOS: string = 'vera_group_contribution_undos_total';

export type SuggestionResult = 'ok' | 'targets_not_set' | 'values_unknown';
export type GroupContributionUndoOutcome = 'reverted' | 'partial' | 'noop' | 'skipped';

@Injectable()
export class ContributionMetricsService {
    public constructor(private readonly metrics: MetricsService) {}

    public suggestion(result: SuggestionResult): void {
        this.metrics.count(SUGGESTIONS, { result });
    }

    public groupTargetsWrite(result: GroupTargetsWriteResultCode): void {
        this.metrics.count(GROUP_TARGETS_WRITES, { result });
    }

    public groupContribution(status: GroupContributionStatus): void {
        this.metrics.count(GROUP_CONTRIBUTIONS, { result: status });
    }

    public groupContributionRegister(result: GroupContributionRegisterResultCode): void {
        this.metrics.count(GROUP_CONTRIBUTION_REGISTERS, { result });
    }

    public groupContributionUndo(result: GroupContributionUndoOutcome): void {
        this.metrics.count(GROUP_CONTRIBUTION_UNDOS, { result });
    }
}

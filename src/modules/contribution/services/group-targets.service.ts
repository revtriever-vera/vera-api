import { Injectable } from '@nestjs/common';
import { AssetClass, ClassReaderService } from '../../allocation/services/class-reader.service';
import { suggestGroupTargetsFromLegacy } from '../domain/group-targets';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetItem, GroupTargetMap, GroupTargetsRead, GroupTargetsState } from '../domain/group-targets.types';

export type {
    BlockedItemReason,
    BlockedPortfolioItem,
    GroupContributionPlan,
    GroupContributionState,
    GroupContributionStatus,
    GroupOnlyContributionPlan,
    GroupTargetItem,
    GroupTargetMap,
    GroupTargetsExport,
    GroupTargetsRead,
    GroupTargetsUndoResult,
    GroupTargetsWriteResult,
    MissingSplitContributionPlan,
    ReadyGroupContributionPlan,
    UncertainBalancesContributionPlan
} from '../domain/group-targets.types';

export interface ContributionTargetLookup {
    readonly targets: GroupTargetMap | null;
    readonly suggestedTargets: GroupTargetItem[] | null;
}

@Injectable()
export class GroupTargetsService {
    public constructor(
        private readonly targets: GroupTargetsDomain,
        private readonly classes: ClassReaderService
    ) {}

    public async read(): Promise<GroupTargetsRead> {
        const current: GroupTargetsState | null = await this.targets.findCurrent();
        if (current !== null) {
            return { chosen: true, targets: current.targets, suggestedTargets: null, updatedAt: current.updatedAt };
        }
        return { chosen: false, targets: null, suggestedTargets: await this.legacySuggestion(), updatedAt: null };
    }

    public async readForContribution(): Promise<ContributionTargetLookup> {
        const targets: GroupTargetMap | null = await this.targets.findCurrentMap();
        if (targets !== null) {
            return { targets, suggestedTargets: null };
        }
        return { targets: null, suggestedTargets: await this.legacySuggestion() };
    }

    private async legacySuggestion(): Promise<GroupTargetItem[] | null> {
        const edited: readonly AssetClass[] | null = await this.classes.listEditedForCompany();
        return edited === null ? null : suggestGroupTargetsFromLegacy(edited);
    }
}

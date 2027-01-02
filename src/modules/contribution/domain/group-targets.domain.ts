import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';
import { PortfolioGroupTargetsRepository } from '../repositories/portfolio-group-targets.repository';
import { groupTargetsInverseSchema } from '../validation/group-targets.schemas';
import { columnsFromTargets, resolveGroupTargets, sameGroupTargets, targetsFromRow, toGroupTargetItems } from './group-targets';
import {
    GroupTargetItem,
    GroupTargetMap,
    GroupTargetsExport,
    GroupTargetsInverse,
    GroupTargetsRow,
    GroupTargetsState,
    GroupTargetsUndoResult,
    GroupTargetsWriteResult,
    PendingGroupTargetsChange
} from './group-targets.types';

function activeItemsOf(row: GroupTargetsRow | null): GroupTargetItem[] | null {
    return row === null ? null : toGroupTargetItems(targetsFromRow(row));
}

function writeResultOf(row: GroupTargetsRow, targets: GroupTargetMap): GroupTargetsWriteResult {
    return {
        targets: toGroupTargetItems(targets),
        updatedAt: row.updatedAt.toISOString(),
        undo: { changeId: row.changeId }
    };
}

function isPendingRepeat(existing: GroupTargetsRow, targets: GroupTargetMap): boolean {
    return existing.previousTargets !== null && sameGroupTargets(targetsFromRow(existing), targets);
}

function pendingChangeOf(row: GroupTargetsRow): PendingGroupTargetsChange | null {
    if (row.previousTargets === null) {
        return null;
    }
    return { changeId: row.changeId, ...groupTargetsInverseSchema.parse(row.previousTargets) };
}

@Injectable()
export class GroupTargetsDomain {
    public constructor(private readonly repository: PortfolioGroupTargetsRepository) {}

    public async findCurrent(): Promise<GroupTargetsState | null> {
        const row: GroupTargetsRow | null = await this.repository.findCurrent();
        if (row === null) {
            return null;
        }
        return { targets: toGroupTargetItems(targetsFromRow(row)), updatedAt: row.updatedAt.toISOString() };
    }

    public async findCurrentMap(): Promise<GroupTargetMap | null> {
        const row: GroupTargetsRow | null = await this.repository.findCurrent();
        return row === null ? null : targetsFromRow(row);
    }

    public async hasCurrent(): Promise<boolean> {
        return (await this.repository.findCurrent()) !== null;
    }

    public async findCurrentForExport(): Promise<GroupTargetsExport> {
        const row: GroupTargetsRow | null = await this.repository.findCurrent();
        if (row === null) {
            return { targets: null, updatedAt: null, pendingChange: null };
        }
        return {
            targets: toGroupTargetItems(targetsFromRow(row)),
            updatedAt: row.updatedAt.toISOString(),
            pendingChange: pendingChangeOf(row)
        };
    }

    public async save(inputs: readonly GroupTargetItem[]): Promise<GroupTargetsWriteResult> {
        const targets: GroupTargetMap = resolveGroupTargets(inputs);
        const existing: GroupTargetsRow | null = await this.repository.lockCompany();
        if (existing !== null && isPendingRepeat(existing, targets)) {
            return writeResultOf(existing, targets);
        }
        const inverse: GroupTargetsInverse = existing === null ? { kind: 'empty' } : { kind: 'targets', targets: targetsFromRow(existing) };
        const saved: GroupTargetsRow = await this.repository.saveCurrent({
            ...columnsFromTargets(targets),
            changeId: IdUtil.newId(),
            previousTargets: JSON.stringify(inverse)
        });
        return writeResultOf(saved, targets);
    }

    public async undo(changeId: string): Promise<GroupTargetsUndoResult> {
        const active: GroupTargetsRow | null = await this.repository.lockCompany();
        const matching: GroupTargetsRow | null = await this.repository.findByChangeIdWithDeleted(changeId);
        if (matching === null) {
            return { reverted: false, skipped: true, targets: activeItemsOf(active) };
        }
        if (matching.previousTargets === null) {
            return { reverted: false, skipped: false, targets: activeItemsOf(active) };
        }
        return this.applyInverse(changeId, groupTargetsInverseSchema.parse(matching.previousTargets));
    }

    private async applyInverse(changeId: string, inverse: GroupTargetsInverse): Promise<GroupTargetsUndoResult> {
        if (inverse.kind === 'empty') {
            await this.repository.clearFirstSave(changeId);
            return { reverted: true, skipped: false, targets: null };
        }
        await this.repository.restoreTargets(changeId, columnsFromTargets(inverse.targets));
        return { reverted: true, skipped: false, targets: toGroupTargetItems(inverse.targets) };
    }
}

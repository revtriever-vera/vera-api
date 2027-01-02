import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { GroupTargetsMustSum100Error } from '../domain/contribution.errors';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetItem } from '../domain/group-targets.types';
import { ContributionLogService } from '../services/contribution-log.service';
import { ContributionMetricsService } from '../services/contribution-metrics.service';
import { GroupTargetsService } from '../services/group-targets.service';
import { GroupTargetsApplication } from './group-targets.application';

const ITEMS: GroupTargetItem[] = [
    { group: 'fixed_income', targetBps: 6000 },
    { group: 'stocks', targetBps: 2500 },
    { group: 'real_estate_funds', targetBps: 1500 },
    { group: 'international', targetBps: 0 },
    { group: 'crypto', targetBps: 0 }
];

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('GroupTargetsApplication', () => {
    it('lê pelo serviço, grava com log/métrica e desfaz dentro de transação', async () => {
        const changeId = IdUtil.newId();
        const saved = { targets: ITEMS, updatedAt: '2027-01-02T10:00:00.000Z', undo: { changeId } };
        const undone = { reverted: true, skipped: false, targets: null };
        const readResult = { chosen: true, targets: ITEMS, suggestedTargets: null, updatedAt: saved.updatedAt };
        const groupTargetsSaved = vi.fn();
        const groupTargetsUndone = vi.fn();
        const groupTargetsWrite = vi.fn();
        const app = new GroupTargetsApplication(
            { save: vi.fn().mockResolvedValue(saved), undo: vi.fn().mockResolvedValue(undone) } as unknown as GroupTargetsDomain,
            { read: vi.fn().mockResolvedValue(readResult) } as unknown as GroupTargetsService,
            { groupTargetsSaved, groupTargetsUndone } as unknown as ContributionLogService,
            { groupTargetsWrite } as unknown as ContributionMetricsService
        );

        await expect(app.read()).resolves.toEqual(readResult);
        await expect(app.save(ITEMS)).resolves.toEqual(saved);
        await expect(app.undo(changeId)).resolves.toEqual(undone);
        expect(groupTargetsSaved).toHaveBeenCalledWith('saved');
        expect(groupTargetsWrite).toHaveBeenCalledWith('saved');
        expect(groupTargetsUndone).toHaveBeenCalledWith(true, false);
    });

    it('registra must_sum_100 quando a soma não fecha 100%', async () => {
        const groupTargetsSaved = vi.fn();
        const groupTargetsWrite = vi.fn();
        const app = new GroupTargetsApplication(
            { save: vi.fn().mockRejectedValue(new GroupTargetsMustSum100Error(9900)) } as unknown as GroupTargetsDomain,
            {} as unknown as GroupTargetsService,
            { groupTargetsSaved } as unknown as ContributionLogService,
            { groupTargetsWrite } as unknown as ContributionMetricsService
        );

        await expect(app.save([{ group: 'stocks', targetBps: 9900 }])).rejects.toBeInstanceOf(GroupTargetsMustSum100Error);
        expect(groupTargetsSaved).toHaveBeenCalledWith('must_sum_100');
        expect(groupTargetsWrite).toHaveBeenCalledWith('must_sum_100');
    });
});

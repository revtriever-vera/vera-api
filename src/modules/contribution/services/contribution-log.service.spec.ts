import { describe, expect, it, vi } from 'vitest';
import { LogService } from '../../../core/observability/log.service';
import { ContributionLogService } from './contribution-log.service';

describe('ContributionLogService', () => {
    it('logs the counters of a suggestion under the contribution-suggest identifier', () => {
        const info = vi.fn();

        new ContributionLogService({ info } as unknown as LogService).suggested({
            classesFunded: 3,
            assetsFunded: 5,
            warnings: 0,
            classesUnknown: 1
        });

        expect(info).toHaveBeenCalledExactlyOnceWith({
            message: 'contribution suggested',
            identifier: 'contribution-suggest',
            meta: { classesFunded: 3, assetsFunded: 5, warnings: 0, classesUnknown: 1 }
        });
    });

    it('logs the refusal without any value', () => {
        const info = vi.fn();

        new ContributionLogService({ info } as unknown as LogService).targetsNotSet();

        expect(info.mock.calls[0]?.[0]).toMatchObject({ identifier: 'contribution-suggest', meta: { result: 'targets_not_set' } });
    });

    it('logs the refusal for unknown values without any value', () => {
        const info = vi.fn();

        new ContributionLogService({ info } as unknown as LogService).valuesUnknown();

        expect(info.mock.calls[0]?.[0]).toMatchObject({ identifier: 'contribution-suggest', meta: { result: 'values_unknown' } });
    });

    it('logs group targets writes, undos and group contribution plans without monetary values', () => {
        const info = vi.fn();
        const logs = new ContributionLogService({ info } as unknown as LogService);

        logs.groupTargetsSaved('saved');
        logs.groupTargetsUndone(true, false);
        logs.groupContributionComputed({ status: 'ready', groupsFunded: 2, blockedCount: 0, hasAmount: true });

        expect(info).toHaveBeenNthCalledWith(1, {
            message: 'group targets write completed',
            identifier: 'contribution-group-targets',
            meta: { result: 'saved' }
        });
        expect(info).toHaveBeenNthCalledWith(2, {
            message: 'group targets undo completed',
            identifier: 'contribution-group-targets',
            meta: { reverted: true, skipped: false }
        });
        expect(info).toHaveBeenNthCalledWith(3, {
            message: 'group contribution plan computed',
            identifier: 'contribution-groups',
            meta: { status: 'ready', groupsFunded: 2, blockedCount: 0, hasAmount: true }
        });

        logs.groupContributionRegistered({ result: 'registered', groupsFunded: 2 });
        logs.groupContributionUndone({ revertedCount: 2, skippedCount: 0 });

        expect(info).toHaveBeenNthCalledWith(4, {
            message: 'group contribution register completed',
            identifier: 'contribution-groups',
            meta: { result: 'registered', groupsFunded: 2 }
        });
        expect(info).toHaveBeenNthCalledWith(5, {
            message: 'group contribution undo completed',
            identifier: 'contribution-groups',
            meta: { revertedCount: 2, skippedCount: 0 }
        });
    });
});

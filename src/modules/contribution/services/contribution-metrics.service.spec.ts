import { describe, expect, it, vi } from 'vitest';
import { MetricsService } from '../../../core/observability/metrics.service';
import { ContributionMetricsService } from './contribution-metrics.service';

describe('ContributionMetricsService', () => {
    it('counts the suggestions by result', () => {
        const count = vi.fn();

        new ContributionMetricsService({ count } as unknown as MetricsService).suggestion('targets_not_set');

        expect(count).toHaveBeenCalledExactlyOnceWith('vera_contribution_suggestions_total', { result: 'targets_not_set' });
    });

    it('counts group targets writes and group contribution plans by result', () => {
        const count = vi.fn();
        const metrics = new ContributionMetricsService({ count } as unknown as MetricsService);

        metrics.groupTargetsWrite('saved');
        metrics.groupContribution('missing_split');
        metrics.groupContributionRegister('registered');
        metrics.groupContributionUndo('reverted');

        expect(count).toHaveBeenNthCalledWith(1, 'vera_group_targets_writes_total', { result: 'saved' });
        expect(count).toHaveBeenNthCalledWith(2, 'vera_group_contributions_total', { result: 'missing_split' });
        expect(count).toHaveBeenNthCalledWith(3, 'vera_group_contribution_registers_total', { result: 'registered' });
        expect(count).toHaveBeenNthCalledWith(4, 'vera_group_contribution_undos_total', { result: 'reverted' });
    });
});

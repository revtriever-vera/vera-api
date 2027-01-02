import { describe, expect, it, vi } from 'vitest';
import { INVESTMENT_GROUPS } from '../../portfolio/services/holding-groups.service';
import { UnifiedPortfolio, UnifiedPortfolioService } from '../../unified-portfolio/services/unified-portfolio.service';
import { ContributionLogService } from '../services/contribution-log.service';
import { ContributionMetricsService } from '../services/contribution-metrics.service';
import { GroupTargetsService } from '../services/group-targets.service';
import { GroupContributionApplication } from './group-contribution.application';

function unified(values: readonly number[]): UnifiedPortfolio {
    const totalMinor = values.reduce((sum, value) => sum + value, 0);
    return {
        currency: 'BRL',
        asOf: '2027-01-02',
        empty: totalMinor === 0,
        totalMinor,
        usdRate: null,
        groups: INVESTMENT_GROUPS.map((group, index) => ({
            group,
            valueMinor: values[index] ?? 0,
            shareBps: totalMinor === 0 ? 0 : Math.round(((values[index] ?? 0) * 10_000) / totalMinor),
            hasGroupTotal: false,
            items: [],
            replacedItems: []
        })),
        quality: {
            missingQuotes: 0,
            staleQuotes: 0,
            missingRates: 0,
            estimatedFixedIncome: 0,
            indexDataMissing: 0,
            uncertainBalances: 0
        }
    };
}

describe('GroupContributionApplication', () => {
    it('responde missing_split com a sugestão legada sem ler a carteira quando não há divisão salva', async () => {
        const readPortfolio = vi.fn();
        const groupContribution = vi.fn();
        const groupContributionComputed = vi.fn();
        const suggestedTargets = [
            { group: 'fixed_income' as const, targetBps: 6000 },
            { group: 'stocks' as const, targetBps: 2500 },
            { group: 'real_estate_funds' as const, targetBps: 1500 },
            { group: 'international' as const, targetBps: 0 },
            { group: 'crypto' as const, targetBps: 0 }
        ];
        const app = new GroupContributionApplication(
            { readForContribution: vi.fn().mockResolvedValue({ targets: null, suggestedTargets }) } as unknown as GroupTargetsService,
            { read: readPortfolio } as unknown as UnifiedPortfolioService,
            { groupContributionComputed } as unknown as ContributionLogService,
            { groupContribution } as unknown as ContributionMetricsService
        );

        const result = await app.plan(120_000);

        expect(result).toEqual({
            status: 'missing_split',
            suggestedTargets
        });
        expect(readPortfolio).not.toHaveBeenCalled();
        expect(groupContribution).toHaveBeenCalledWith('missing_split');
        expect(groupContributionComputed).toHaveBeenCalledWith({
            status: 'missing_split',
            groupsFunded: 0,
            blockedCount: 0,
            hasAmount: true
        });
    });

    it('calcula sobre a carteira unificada com valor e sem valor, registrando log e métrica sem valores em dinheiro', async () => {
        const groupContribution = vi.fn();
        const groupContributionComputed = vi.fn();
        const app = new GroupContributionApplication(
            {
                readForContribution: vi.fn().mockResolvedValue({
                    targets: { fixed_income: 6000, stocks: 2500, real_estate_funds: 1500, international: 0, crypto: 0 },
                    suggestedTargets: null
                })
            } as unknown as GroupTargetsService,
            { read: vi.fn().mockResolvedValue(unified([4_240_000, 900_000, 1_100_000, 0, 0])) } as unknown as UnifiedPortfolioService,
            { groupContributionComputed } as unknown as ContributionLogService,
            { groupContribution } as unknown as ContributionMetricsService
        );

        const withAmount = await app.plan(900_000);
        const withoutAmount = await app.plan(null);

        expect(withAmount.status).toBe('ready');
        if (withAmount.status !== 'ready') {
            throw new Error('expected ready');
        }
        expect(withAmount.groups.filter((item) => item.amountMinor > 0).map((item) => [item.group, item.amountMinor])).toEqual([
            ['fixed_income', 42_626],
            ['stocks', 857_374]
        ]);
        expect(withoutAmount).toEqual({ status: 'group_only', priorityGroup: 'stocks' });
        expect(groupContribution).toHaveBeenNthCalledWith(1, 'ready');
        expect(groupContribution).toHaveBeenNthCalledWith(2, 'group_only');
        expect(groupContributionComputed).toHaveBeenNthCalledWith(1, {
            status: 'ready',
            groupsFunded: 2,
            blockedCount: 0,
            hasAmount: true
        });
        expect(groupContributionComputed).toHaveBeenNthCalledWith(2, {
            status: 'group_only',
            groupsFunded: 0,
            blockedCount: 0,
            hasAmount: false
        });
    });
});

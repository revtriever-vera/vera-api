import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalancesService } from '../../investment-balances/services/investment-balances.service';
import { INVESTMENT_GROUPS } from '../../portfolio/services/holding-groups.service';
import { UnifiedPortfolio, UnifiedPortfolioService } from '../../unified-portfolio/services/unified-portfolio.service';
import {
    GroupContributionAllocationsMismatchError,
    GroupContributionMissingSplitError,
    GroupContributionPlanChangedError,
    GroupContributionRequestAlreadyUsedError,
    GroupContributionRequestConflictError,
    GroupContributionUncertainBalancesError
} from '../domain/contribution.errors';
import { ContributionLogService } from '../services/contribution-log.service';
import { ContributionMetricsService } from '../services/contribution-metrics.service';
import { GroupTargetsService } from '../services/group-targets.service';
import { GroupContributionApplication } from './group-contribution.application';

const PROTOTYPE_TARGETS = {
    fixed_income: 6000,
    stocks: 2500,
    real_estate_funds: 1500,
    international: 0,
    crypto: 0
} as const;

function unified(values: readonly number[], uncertain: boolean = false): UnifiedPortfolio {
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
            items:
                uncertain && index === 0
                    ? [
                          {
                              kind: 'balance',
                              id: IdUtil.newId(),
                              group,
                              name: 'CDB',
                              symbol: null,
                              bank: null,
                              product: null,
                              assetId: null,
                              classId: null,
                              market: null,
                              quantity: null,
                              unitPrice: null,
                              priceCurrency: null,
                              nativeValueMinor: values[index] ?? 0,
                              nativeCurrency: 'BRL',
                              valueMinor: values[index] ?? 0,
                              valueDate: '2027-01-02',
                              valueSource: 'balance',
                              balanceSource: 'manual',
                              isGroupTotal: false,
                              uncertain: true,
                              missingQuote: false,
                              stale: false,
                              missingRate: false,
                              estimated: false,
                              matured: false,
                              indexDataMissing: false,
                              replaces: null
                          }
                      ]
                    : [],
            replacedItems: []
        })),
        quality: {
            missingQuotes: 0,
            staleQuotes: 0,
            missingRates: 0,
            estimatedFixedIncome: 0,
            indexDataMissing: 0,
            uncertainBalances: uncertain ? 1 : 0
        }
    };
}

function makeDeps() {
    const readForContribution = vi.fn().mockResolvedValue({ targets: PROTOTYPE_TARGETS, suggestedTargets: null });
    const readPortfolio = vi.fn().mockResolvedValue(unified([4_240_000, 900_000, 1_100_000, 0, 0]));
    const lockBalances = vi.fn().mockResolvedValue(undefined);
    const findByRequestId = vi.fn().mockResolvedValue([]);
    const today = vi.fn().mockResolvedValue('2027-01-02');
    const addBatch = vi.fn();
    const groupContributionComputed = vi.fn();
    const groupContributionRegistered = vi.fn();
    const groupContribution = vi.fn();
    const groupContributionRegister = vi.fn();
    const app = new GroupContributionApplication(
        { readForContribution } as unknown as GroupTargetsService,
        { read: readPortfolio } as unknown as UnifiedPortfolioService,
        { lockWrites: lockBalances, findByRequestId, today, addBatch } as unknown as InvestmentBalancesService,
        { groupContributionComputed, groupContributionRegistered } as unknown as ContributionLogService,
        { groupContribution, groupContributionRegister } as unknown as ContributionMetricsService
    );
    return {
        app,
        readForContribution,
        readPortfolio,
        lockBalances,
        findByRequestId,
        today,
        addBatch,
        groupContributionComputed,
        groupContributionRegistered,
        groupContribution,
        groupContributionRegister
    };
}

describe('GroupContributionApplication', () => {
    beforeEach(() => {
        TransactionalContext.set({
            withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn()
        } as unknown as DatabaseClient);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('responde missing_split com a sugestão legada sem ler a carteira quando não há divisão salva', async () => {
        const deps = makeDeps();
        const suggestedTargets = [
            { group: 'fixed_income' as const, targetBps: 6000 },
            { group: 'stocks' as const, targetBps: 2500 },
            { group: 'real_estate_funds' as const, targetBps: 1500 },
            { group: 'international' as const, targetBps: 0 },
            { group: 'crypto' as const, targetBps: 0 }
        ];
        deps.readForContribution.mockResolvedValue({ targets: null, suggestedTargets });

        const result = await deps.app.plan(120_000);

        expect(result).toEqual({
            status: 'missing_split',
            suggestedTargets
        });
        expect(deps.readPortfolio).not.toHaveBeenCalled();
        expect(deps.groupContribution).toHaveBeenCalledWith('missing_split');
        expect(deps.groupContributionComputed).toHaveBeenCalledWith({
            status: 'missing_split',
            groupsFunded: 0,
            blockedCount: 0,
            hasAmount: true
        });
    });

    it('calcula sobre a carteira unificada com valor e sem valor, registrando log e métrica sem valores em dinheiro', async () => {
        const deps = makeDeps();

        const withAmount = await deps.app.plan(900_000);
        const withoutAmount = await deps.app.plan(null);

        expect(withAmount.status).toBe('ready');
        if (withAmount.status !== 'ready') {
            throw new Error('expected ready');
        }
        expect(withAmount.groups.filter((item) => item.amountMinor > 0).map((item) => [item.group, item.amountMinor])).toEqual([
            ['fixed_income', 42_626],
            ['stocks', 857_374]
        ]);
        expect(withoutAmount).toEqual({ status: 'group_only', priorityGroup: 'stocks' });
        expect(deps.groupContribution).toHaveBeenNthCalledWith(1, 'ready');
        expect(deps.groupContribution).toHaveBeenNthCalledWith(2, 'group_only');
        expect(deps.groupContributionComputed).toHaveBeenNthCalledWith(1, {
            status: 'ready',
            groupsFunded: 2,
            blockedCount: 0,
            hasAmount: true
        });
        expect(deps.groupContributionComputed).toHaveBeenNthCalledWith(2, {
            status: 'group_only',
            groupsFunded: 0,
            blockedCount: 0,
            hasAmount: false
        });
    });

    it('registra o aporte de R$ 9.000 em ordem canônica sob a trava dos saldos e devolve apenas o handle de desfazer', async () => {
        const deps = makeDeps();
        const requestId = IdUtil.newId();
        const rfId = IdUtil.newId();
        const stocksId = IdUtil.newId();
        const order: string[] = [];
        deps.lockBalances.mockImplementation(() => {
            order.push('lock');
            return Promise.resolve();
        });
        deps.readPortfolio.mockImplementation(() => {
            order.push('read-portfolio');
            return Promise.resolve(unified([4_240_000, 900_000, 1_100_000, 0, 0]));
        });
        deps.addBatch.mockResolvedValue({
            balances: [{ id: rfId }, { id: stocksId }],
            undo: { changeId: requestId, balanceIds: [rfId, stocksId] }
        });

        const result = await deps.app.register({
            requestId,
            amountMinor: 900_000,
            totalBeforeMinor: 6_240_000,
            allocations: [
                { group: 'stocks', amountMinor: 857_374 },
                { group: 'fixed_income', amountMinor: 42_626 }
            ]
        });

        expect(order).toEqual(['lock', 'read-portfolio']);
        expect(deps.addBatch).toHaveBeenCalledWith(
            [
                { group: 'fixed_income', valueMinor: 42_626, valueDate: undefined },
                { group: 'stocks', valueMinor: 857_374, valueDate: undefined }
            ],
            'contribution',
            requestId
        );
        expect(result).toEqual({ changeId: requestId, balanceIds: [rfId, stocksId] });
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('registered');
        expect(deps.groupContributionRegistered).toHaveBeenCalledWith({ result: 'registered', groupsFunded: 2 });
    });

    it('reaproveita pedido repetido, compara data gravada e recusa saldo corrigido, desfeito ou corpo diferente', async () => {
        const deps = makeDeps();
        const requestId = IdUtil.newId();
        const balanceId = IdUtil.newId();
        const active = [
            { id: balanceId, changeId: requestId, group: 'stocks' as const, valueMinor: 120_000, valueDate: '2027-01-02', deleted: false }
        ];
        deps.findByRequestId.mockResolvedValue(active);

        expect(
            await deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }]
            })
        ).toEqual({ changeId: requestId, balanceIds: [balanceId] });
        expect(
            await deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }],
                valueDate: '2027-01-02'
            })
        ).toEqual({ changeId: requestId, balanceIds: [balanceId] });
        expect(deps.addBatch).not.toHaveBeenCalled();
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('replayed');

        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'fixed_income', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionRequestConflictError);
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('request_id_conflict');

        deps.findByRequestId.mockResolvedValue([{ ...active[0]!, valueDate: '2026-10-02' }]);
        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionRequestConflictError);

        deps.findByRequestId.mockResolvedValue([{ ...active[0]!, changeId: IdUtil.newId() }]);
        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionRequestAlreadyUsedError);

        deps.findByRequestId.mockResolvedValue([{ ...active[0]!, deleted: true }]);
        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionRequestAlreadyUsedError);
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('already_used');
    });

    it('recusa soma divergente, divisão ausente, saldo em dúvida, total anterior mudado e plano desatualizado sem gravar saldos', async () => {
        const deps = makeDeps();
        const requestId = IdUtil.newId();

        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 100_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionAllocationsMismatchError);
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('allocations_mismatch');

        deps.readForContribution.mockResolvedValueOnce({ targets: null, suggestedTargets: null });
        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionMissingSplitError);
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('missing_split');

        deps.readPortfolio.mockResolvedValueOnce(unified([4_240_000, 900_000, 1_100_000, 0, 0], true));
        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionUncertainBalancesError);
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('uncertain_balances');

        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_140_000,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionPlanChangedError);

        await expect(
            deps.app.register({
                requestId,
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                allocations: [{ group: 'fixed_income', amountMinor: 120_000 }]
            })
        ).rejects.toBeInstanceOf(GroupContributionPlanChangedError);
        expect(deps.groupContributionRegister).toHaveBeenCalledWith('plan_changed');
        expect(deps.addBatch).not.toHaveBeenCalled();
    });
});

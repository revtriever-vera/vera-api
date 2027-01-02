import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { HoldingGroupsService } from '../../portfolio/services/holding-groups.service';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';
import {
    InvestmentBalanceDateInFutureError,
    InvestmentBalanceGroupRequiredError,
    InvestmentBalanceTargetGroupMismatchError,
    InvestmentBalanceTargetNotFoundError
} from '../domain/investment-balances.errors';
import { InvestmentBalancesService } from './investment-balances.service';

describe('InvestmentBalancesService', () => {
    beforeEach(() => {
        TransactionalContext.set({
            withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn()
        } as unknown as DatabaseClient);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('locks writes first, derives group and snapshot from the target and rejects missing or mismatched targets', async () => {
        const positionId = IdUtil.newId();
        const snapshot = { kind: 'position' as const, quantity: '100', averagePrice: '80' };
        const order: string[] = [];
        const lockWrites = vi.fn().mockImplementation(() => {
            order.push('lock');
            return Promise.resolve();
        });
        const replaceHolding = vi.fn().mockImplementation(() => {
            order.push('write');
            return Promise.resolve({ balance: { id: 'b1' }, undo: { balanceId: 'b1', changeId: 'c1' } });
        });
        const findTarget = vi
            .fn()
            .mockImplementationOnce(() => {
                order.push('read');
                return Promise.resolve({
                    kind: 'position',
                    id: positionId,
                    group: 'fixed_income',
                    name: 'IMAB11',
                    symbol: 'IMAB11',
                    snapshot
                });
            })
            .mockResolvedValueOnce({ kind: 'position', id: positionId, group: 'fixed_income', name: 'IMAB11', symbol: 'IMAB11', snapshot })
            .mockResolvedValueOnce(null);
        const service = new InvestmentBalancesService(
            { lockWrites, replaceHolding } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            { findTarget } as unknown as HoldingGroupsService
        );

        await service.add({ valueMinor: 3_000_000, replaces: { kind: 'position', id: positionId } }, 'manual');
        expect(order).toEqual(['lock', 'read', 'write']);
        expect(replaceHolding).toHaveBeenCalledWith(
            expect.objectContaining({
                group: 'fixed_income',
                valueMinor: 3_000_000,
                replaces: { kind: 'position', id: positionId },
                snapshot
            }),
            '2027-01-02',
            'manual'
        );

        await expect(
            service.add({ group: 'stocks', valueMinor: 3_000_000, replaces: { kind: 'position', id: positionId } }, 'manual')
        ).rejects.toBeInstanceOf(InvestmentBalanceTargetGroupMismatchError);

        await expect(
            service.add({ valueMinor: 3_000_000, replaces: { kind: 'position', id: positionId } }, 'manual')
        ).rejects.toBeInstanceOf(InvestmentBalanceTargetNotFoundError);
    });

    it('rejects future dates and missing group on standalone add', async () => {
        const service = new InvestmentBalancesService(
            { lockWrites: vi.fn().mockResolvedValue(undefined) } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            {} as unknown as HoldingGroupsService
        );

        await expect(service.add({ group: 'stocks', valueMinor: 100, valueDate: '2027-01-03' }, 'manual')).rejects.toBeInstanceOf(
            InvestmentBalanceDateInFutureError
        );
        await expect(service.add({ valueMinor: 100 }, 'manual')).rejects.toBeInstanceOf(InvestmentBalanceGroupRequiredError);
    });

    it('lists superseded balances and holdings when setting a group total after acquiring the lock', async () => {
        const positionId = IdUtil.newId();
        const balanceId = IdUtil.newId();
        const lockWrites = vi.fn().mockResolvedValue(undefined);
        const holding = {
            kind: 'position' as const,
            id: positionId,
            name: 'Itau',
            symbol: 'ITUB4',
            valueMinor: 2_800_000,
            valueDate: '2027-01-02',
            missingQuote: false,
            missingRate: false,
            snapshot: { kind: 'position' as const, quantity: '1000', averagePrice: null }
        };
        const service = new InvestmentBalancesService(
            {
                lockWrites,
                setGroupTotal: vi.fn().mockResolvedValue({
                    balance: { id: 'gt-1', group: 'stocks', valueMinor: 4_000_000, isGroupTotal: true },
                    undo: { balanceId: 'gt-1', changeId: 'c1' },
                    replacedRecords: [
                        {
                            balance: {
                                id: balanceId,
                                group: 'stocks',
                                currency: 'BRL',
                                source: 'manual',
                                isGroupTotal: false,
                                name: 'XP',
                                bank: null,
                                product: null,
                                uncertain: false,
                                valueMinor: 500_000,
                                valueDate: '2027-01-01',
                                replaces: null
                            },
                            snapshot: null
                        }
                    ]
                })
            } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            { listInGroup: vi.fn().mockResolvedValue([holding]) } as unknown as HoldingGroupsService
        );

        const written = await service.setGroupTotal({ group: 'stocks', valueMinor: 4_000_000 });

        expect(lockWrites).toHaveBeenCalledTimes(1);
        expect(written.replacedItems).toHaveLength(2);
        expect(written.replacedItems[0]).toMatchObject({
            kind: 'position',
            id: positionId,
            symbol: 'ITUB4',
            valueMinor: 2_800_000,
            missingQuote: false,
            missingRate: false
        });
        expect(written.replacedItems[1]).toMatchObject({ kind: 'balance', id: balanceId, name: 'XP', valueMinor: 500_000 });
    });

    it('projects current group and filters stale replacements in list, and updates snapshot on replacement PATCH', async () => {
        const positionId = IdUtil.newId();
        const balanceId = IdUtil.newId();
        const snapshot = { kind: 'position' as const, quantity: '1000', averagePrice: null };
        const balance = {
            id: balanceId,
            group: 'stocks' as const,
            currency: 'BRL' as const,
            source: 'manual' as const,
            isGroupTotal: false,
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            valueMinor: 3_000_000,
            valueDate: '2027-01-01',
            replaces: { kind: 'position' as const, id: positionId }
        };
        const correctReplacement = vi
            .fn()
            .mockResolvedValue({ balance: { ...balance, group: 'fixed_income' }, undo: { balanceId, changeId: 'c2' } });
        const service = new InvestmentBalancesService(
            {
                lockWrites: vi.fn().mockResolvedValue(undefined),
                listRecords: vi.fn().mockResolvedValue([{ balance, snapshot }]),
                findRecordById: vi.fn().mockResolvedValue({ balance, snapshot }),
                correctReplacement
            } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            {
                listTargets: vi
                    .fn()
                    .mockResolvedValue([
                        { kind: 'position', id: positionId, group: 'fixed_income', name: 'ITUB4', symbol: 'ITUB4', snapshot }
                    ]),
                findTarget: vi.fn().mockResolvedValue({
                    kind: 'position',
                    id: positionId,
                    group: 'fixed_income',
                    name: 'ITUB4',
                    symbol: 'ITUB4',
                    snapshot
                })
            } as unknown as HoldingGroupsService
        );

        expect(await service.list()).toEqual([{ ...balance, group: 'fixed_income' }]);
        await service.correct(balanceId, { valueMinor: 3_100_000 });
        expect(correctReplacement).toHaveBeenCalledWith(balanceId, { valueMinor: 3_100_000 }, '2027-01-02', 'fixed_income', snapshot);
    });

    it('locks writes, resolves dates per item on addBatch and rejects future dates before inserting', async () => {
        const requestId = IdUtil.newId();
        const lockWrites = vi.fn().mockResolvedValue(undefined);
        const insertBatch = vi.fn().mockResolvedValue({ balances: [], undo: { changeId: 'c1', balanceIds: ['b1', 'b2'] } });
        const service = new InvestmentBalancesService(
            { lockWrites, insertBatch } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            {} as unknown as HoldingGroupsService
        );

        await service.addBatch(
            [
                { group: 'fixed_income', valueMinor: 42_626 },
                { group: 'stocks', valueMinor: 857_374, valueDate: '2027-01-01' }
            ],
            'contribution',
            requestId
        );

        expect(lockWrites).toHaveBeenCalledTimes(1);
        expect(insertBatch).toHaveBeenCalledWith(
            [
                { group: 'fixed_income', valueMinor: 42_626, valueDate: '2027-01-02' },
                { group: 'stocks', valueMinor: 857_374, valueDate: '2027-01-01' }
            ],
            'contribution',
            requestId
        );

        await expect(
            service.addBatch([{ group: 'stocks', valueMinor: 120_000, valueDate: '2027-01-03' }], 'contribution')
        ).rejects.toBeInstanceOf(InvestmentBalanceDateInFutureError);
        expect(insertBatch).toHaveBeenCalledTimes(1);
    });

    it('dispatches single and batch undos and exposes lockWrites and findByRequestId', async () => {
        const changeId = IdUtil.newId();
        const balanceId = IdUtil.newId();
        const secondId = IdUtil.newId();
        const requestId = IdUtil.newId();
        const lockWrites = vi.fn().mockResolvedValue(undefined);
        const findByRequestId = vi.fn().mockResolvedValue([]);
        const undo = vi.fn().mockResolvedValue({ revertedIds: [balanceId], skippedIds: [] });
        const service = new InvestmentBalancesService(
            { lockWrites, findByRequestId, undo } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            {} as unknown as HoldingGroupsService
        );

        await service.lockWrites();
        expect(await service.today()).toBe('2027-01-02');
        expect(await service.findByRequestId(requestId)).toEqual([]);
        await service.undo({ changeId, balanceId });
        await service.undo({ changeId, balanceIds: [balanceId, secondId] });
        expect(await service.undo({ changeId })).toEqual({ revertedIds: [], skippedIds: [] });

        expect(lockWrites).toHaveBeenCalledTimes(1);
        expect(findByRequestId).toHaveBeenCalledWith(requestId);
        expect(undo).toHaveBeenNthCalledWith(1, { changeId, balanceId });
        expect(undo).toHaveBeenNthCalledWith(2, { changeId, balanceIds: [balanceId, secondId] });
    });
});

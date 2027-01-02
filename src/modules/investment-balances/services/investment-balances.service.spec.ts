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

    it('derives group from the replaced target and rejects missing targets or mismatched groups', async () => {
        const positionId = IdUtil.newId();
        const replaceHolding = vi.fn().mockResolvedValue({ balance: { id: 'b1' }, undo: { balanceId: 'b1', changeId: 'c1' } });
        const findTarget = vi
            .fn()
            .mockResolvedValueOnce({ kind: 'position', id: positionId, group: 'fixed_income', name: 'IMAB11', symbol: 'IMAB11' })
            .mockResolvedValueOnce({ kind: 'position', id: positionId, group: 'fixed_income', name: 'IMAB11', symbol: 'IMAB11' })
            .mockResolvedValueOnce(null);
        const service = new InvestmentBalancesService(
            { replaceHolding } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            { findTarget } as unknown as HoldingGroupsService
        );

        await service.add({ valueMinor: 3_000_000, replaces: { kind: 'position', id: positionId } }, 'manual');
        expect(replaceHolding).toHaveBeenCalledWith(
            expect.objectContaining({ group: 'fixed_income', valueMinor: 3_000_000, replaces: { kind: 'position', id: positionId } }),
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
            {} as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            {} as unknown as HoldingGroupsService
        );

        await expect(service.add({ group: 'stocks', valueMinor: 100, valueDate: '2027-01-03' }, 'manual')).rejects.toBeInstanceOf(
            InvestmentBalanceDateInFutureError
        );
        await expect(service.add({ valueMinor: 100 }, 'manual')).rejects.toBeInstanceOf(InvestmentBalanceGroupRequiredError);
    });

    it('lists superseded balances and holdings when setting a group total', async () => {
        const positionId = IdUtil.newId();
        const balanceId = IdUtil.newId();
        const service = new InvestmentBalancesService(
            {
                setGroupTotal: vi.fn().mockResolvedValue({
                    balance: { id: 'gt-1', group: 'stocks', valueMinor: 4_000_000, isGroupTotal: true },
                    undo: { balanceId: 'gt-1', changeId: 'c1' },
                    replacedBalances: [
                        {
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
                        }
                    ]
                })
            } as unknown as InvestmentBalancesDomain,
            { todayInCompany: vi.fn().mockResolvedValue('2027-01-02') } as unknown as CompanyTimezoneService,
            {
                listInGroup: vi
                    .fn()
                    .mockResolvedValue([
                        { kind: 'position', id: positionId, name: 'Itau', symbol: 'ITUB4', valueMinor: 2_800_000, valueDate: '2027-01-02' }
                    ])
            } as unknown as HoldingGroupsService
        );

        const written = await service.setGroupTotal({ group: 'stocks', valueMinor: 4_000_000 });

        expect(written.replacedItems).toHaveLength(2);
        expect(written.replacedItems[0]).toMatchObject({ kind: 'position', id: positionId, symbol: 'ITUB4', valueMinor: 2_800_000 });
        expect(written.replacedItems[1]).toMatchObject({ kind: 'balance', id: balanceId, name: 'XP', valueMinor: 500_000 });
    });
});

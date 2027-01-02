import { describe, expect, it, vi } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalancesService } from '../../investment-balances/services/investment-balances.service';
import { HoldingGroupsService } from '../../portfolio/services/holding-groups.service';
import { UnifiedPortfolioService } from './unified-portfolio.service';

describe('UnifiedPortfolioService', () => {
    it('loads grouped BRL holdings and balances in parallel and combines them without double-counting', async () => {
        const positionId = IdUtil.newId();
        const balanceId = IdUtil.newId();
        const load = vi.fn().mockResolvedValue({
            asOf: '2027-01-02',
            usdRate: { brlPerUnit: '5.50', date: '2027-01-02', source: 'bcb-ptax' },
            holdings: [
                {
                    kind: 'position',
                    id: positionId,
                    group: 'stocks',
                    name: 'Itau',
                    symbol: 'ITUB4',
                    bank: null,
                    product: null,
                    assetId: IdUtil.newId(),
                    classId: IdUtil.newId(),
                    market: 'B3',
                    quantity: '100',
                    unitPrice: '30',
                    priceCurrency: 'BRL',
                    nativeValueMinor: 300_000,
                    nativeCurrency: 'BRL',
                    valueMinor: 300_000,
                    valueDate: '2027-01-02',
                    valueSource: 'quote',
                    missingQuote: false,
                    stale: false,
                    missingRate: false,
                    estimated: false,
                    matured: false,
                    indexDataMissing: false,
                    snapshot: { kind: 'position', quantity: '100', averagePrice: null }
                }
            ]
        });
        const listRecords = vi.fn().mockResolvedValue([
            {
                balance: {
                    id: balanceId,
                    group: 'fixed_income',
                    currency: 'BRL',
                    source: 'manual',
                    isGroupTotal: false,
                    name: 'Reserva',
                    bank: 'Banco A',
                    product: 'CDB',
                    uncertain: false,
                    valueMinor: 700_000,
                    valueDate: '2027-01-02',
                    replaces: null
                },
                snapshot: null
            }
        ]);
        const service = new UnifiedPortfolioService(
            { load } as unknown as HoldingGroupsService,
            { listRecords } as unknown as InvestmentBalancesService
        );
        const now = new Date('2027-01-02T15:00:00Z');

        const result = await service.read(now);

        expect(load).toHaveBeenCalledWith(now);
        expect(listRecords).toHaveBeenCalledTimes(1);
        expect(result.totalMinor).toBe(1_000_000);
        expect(result.groups.find((group) => group.group === 'fixed_income')?.shareBps).toBe(7000);
        expect(result.groups.find((group) => group.group === 'stocks')?.shareBps).toBe(3000);
    });
});

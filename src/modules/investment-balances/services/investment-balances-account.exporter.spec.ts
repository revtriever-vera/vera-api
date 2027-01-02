import { describe, expect, it, vi } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';
import { InvestmentBalancesAccountExporter } from './investment-balances-account.exporter';
import { InvestmentBalancesService } from './investment-balances.service';

describe('InvestmentBalancesAccountExporter', () => {
    it('exports effective balances with current target groups alongside the pending change', async () => {
        const balance = {
            id: IdUtil.newId(),
            group: 'fixed_income' as const,
            currency: 'BRL' as const,
            source: 'manual' as const,
            isGroupTotal: false,
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            valueMinor: 3_000_000,
            valueDate: '2027-01-02',
            replaces: { kind: 'position' as const, id: IdUtil.newId() }
        };
        const pendingChange = { balanceId: balance.id, kind: 'insert' as const, replacedIds: [] };
        const list = vi.fn().mockResolvedValue([balance]);
        const domainPending = vi.fn().mockResolvedValue(pendingChange);
        const exporter = new InvestmentBalancesAccountExporter(
            { pendingChange: domainPending } as unknown as InvestmentBalancesDomain,
            { list } as unknown as InvestmentBalancesService
        );

        const exported = await exporter.exportAll(IdUtil.newId());

        expect(list).toHaveBeenCalledTimes(1);
        expect(exported).toEqual({ balances: [balance], pendingChange });
    });
});

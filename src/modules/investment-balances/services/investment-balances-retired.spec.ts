import { describe, expect, it, vi } from 'vitest';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';
import { InvestmentBalancesPositionRetired } from './investment-balances-position.retired';
import { InvestmentBalancesTitleRetired } from './investment-balances-title.retired';

describe('investment balances retirement ports', () => {
    it('retires position overrides when notified of a retired position', async () => {
        const retireReplacement = vi.fn().mockResolvedValue(undefined);
        const adapter = new InvestmentBalancesPositionRetired({ retireReplacement } as unknown as InvestmentBalancesDomain);

        await adapter.onPositionRetired('pos-1');

        expect(retireReplacement).toHaveBeenCalledWith('position', 'pos-1');
    });

    it('retires fixed-income overrides when notified of a retired title', async () => {
        const retireReplacement = vi.fn().mockResolvedValue(undefined);
        const adapter = new InvestmentBalancesTitleRetired({ retireReplacement } as unknown as InvestmentBalancesDomain);

        await adapter.onTitleRetired('title-1');

        expect(retireReplacement).toHaveBeenCalledWith('fixed_income', 'title-1');
    });
});

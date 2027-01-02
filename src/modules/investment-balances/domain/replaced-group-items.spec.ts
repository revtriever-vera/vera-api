import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalance } from '../validation/investment-balances.schemas';
import { replacedGroupItemsOf } from './replaced-group-items';

function balanceOf(overrides: Partial<InvestmentBalance> = {}): InvestmentBalance {
    return {
        id: IdUtil.newId(),
        group: 'stocks',
        currency: 'BRL',
        source: 'manual',
        isGroupTotal: false,
        name: null,
        bank: null,
        product: null,
        uncertain: false,
        valueMinor: 500_000,
        valueDate: '2027-01-02',
        replaces: null,
        ...overrides
    };
}

describe('replacedGroupItemsOf', () => {
    it('lists previous balances and non-overridden holdings once, enriching override balances with the holding label', () => {
        const itubId = IdUtil.newId();
        const petrId = IdUtil.newId();
        const overrideBalance = balanceOf({
            name: null,
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: itubId }
        });
        const standaloneBalance = balanceOf({ name: 'Carteira XP', valueMinor: 500_000 });

        const items = replacedGroupItemsOf(
            [overrideBalance, standaloneBalance],
            [
                { kind: 'position', id: itubId, name: 'Itau Unibanco', symbol: 'ITUB4', valueMinor: 2_800_000, valueDate: '2027-01-02' },
                { kind: 'position', id: petrId, name: 'Petrobras', symbol: 'PETR4', valueMinor: 1_000_000, valueDate: '2027-01-02' }
            ]
        );

        expect(items).toEqual([
            {
                kind: 'balance',
                id: overrideBalance.id,
                name: 'Itau Unibanco',
                symbol: 'ITUB4',
                valueMinor: 3_000_000,
                valueDate: '2027-01-02',
                replaces: { kind: 'position', id: itubId }
            },
            {
                kind: 'position',
                id: petrId,
                name: 'Petrobras',
                symbol: 'PETR4',
                valueMinor: 1_000_000,
                valueDate: '2027-01-02',
                replaces: null
            },
            {
                kind: 'balance',
                id: standaloneBalance.id,
                name: 'Carteira XP',
                symbol: null,
                valueMinor: 500_000,
                valueDate: '2027-01-02',
                replaces: null
            }
        ]);
    });
});

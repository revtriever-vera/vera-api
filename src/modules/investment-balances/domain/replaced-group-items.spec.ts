import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { HoldingSnapshot } from '../../portfolio/services/holding-groups.service';
import { InvestmentBalance } from '../validation/investment-balances.schemas';
import { BalanceRecord } from './investment-balances.types';
import { replacedGroupItemsOf } from './replaced-group-items';

const POS_1000: HoldingSnapshot = { kind: 'position', quantity: '1000', averagePrice: null };
const POS_500: HoldingSnapshot = { kind: 'position', quantity: '500', averagePrice: null };

function recordOf(overrides: Partial<InvestmentBalance> = {}, snapshot: HoldingSnapshot | null = null): BalanceRecord {
    return {
        balance: {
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
        },
        snapshot
    };
}

describe('replacedGroupItemsOf', () => {
    it('lists previous balances and non-overridden holdings once, enriching override balances with the holding label', () => {
        const itubId = IdUtil.newId();
        const petrId = IdUtil.newId();
        const overrideRecord = recordOf({ name: null, valueMinor: 3_000_000, replaces: { kind: 'position', id: itubId } }, POS_1000);
        const standaloneRecord = recordOf({ name: 'Carteira XP', valueMinor: 500_000 });

        const items = replacedGroupItemsOf(
            [overrideRecord, standaloneRecord],
            [
                {
                    kind: 'position',
                    id: itubId,
                    name: 'Itau Unibanco',
                    symbol: 'ITUB4',
                    valueMinor: 2_800_000,
                    valueDate: '2027-01-02',
                    missingQuote: false,
                    missingRate: false,
                    snapshot: POS_1000
                },
                {
                    kind: 'position',
                    id: petrId,
                    name: 'Petrobras',
                    symbol: 'PETR4',
                    valueMinor: 1_000_000,
                    valueDate: '2027-01-02',
                    missingQuote: false,
                    missingRate: false,
                    snapshot: POS_500
                }
            ]
        );

        expect(items).toEqual([
            {
                kind: 'balance',
                id: overrideRecord.balance.id,
                name: 'Itau Unibanco',
                symbol: 'ITUB4',
                valueMinor: 3_000_000,
                valueDate: '2027-01-02',
                missingQuote: false,
                missingRate: false,
                replaces: { kind: 'position', id: itubId }
            },
            {
                kind: 'position',
                id: petrId,
                name: 'Petrobras',
                symbol: 'PETR4',
                valueMinor: 1_000_000,
                valueDate: '2027-01-02',
                missingQuote: false,
                missingRate: false,
                replaces: null
            },
            {
                kind: 'balance',
                id: standaloneRecord.balance.id,
                name: 'Carteira XP',
                symbol: null,
                valueMinor: 500_000,
                valueDate: '2027-01-02',
                missingQuote: false,
                missingRate: false,
                replaces: null
            }
        ]);
    });

    it('omits absent or stale replacement balances and flags missingRate or missingQuote instead of reporting R$ 0,00', () => {
        const soldPositionId = IdUtil.newId();
        const changedPositionId = IdUtil.newId();
        const usdPositionId = IdUtil.newId();
        const orphanBalance = recordOf({ valueMinor: 3_000_000, replaces: { kind: 'position', id: soldPositionId } }, POS_1000);
        const staleBalance = recordOf({ valueMinor: 3_000_000, replaces: { kind: 'position', id: changedPositionId } }, POS_1000);
        const standaloneBalance = recordOf({ name: 'Caixa corretora', valueMinor: 250_000 });

        const items = replacedGroupItemsOf(
            [orphanBalance, staleBalance, standaloneBalance],
            [
                {
                    kind: 'position',
                    id: changedPositionId,
                    name: 'Itau Unibanco',
                    symbol: 'ITUB4',
                    valueMinor: 1_400_000,
                    valueDate: '2027-01-02',
                    missingQuote: false,
                    missingRate: false,
                    snapshot: POS_500
                },
                {
                    kind: 'position',
                    id: usdPositionId,
                    name: 'Vanguard S&P 500',
                    symbol: 'VOO',
                    valueMinor: 0,
                    valueDate: '2027-01-02',
                    missingQuote: false,
                    missingRate: true,
                    snapshot: POS_500
                }
            ]
        );

        expect(items).toEqual([
            {
                kind: 'position',
                id: changedPositionId,
                name: 'Itau Unibanco',
                symbol: 'ITUB4',
                valueMinor: 1_400_000,
                valueDate: '2027-01-02',
                missingQuote: false,
                missingRate: false,
                replaces: null
            },
            {
                kind: 'balance',
                id: standaloneBalance.balance.id,
                name: 'Caixa corretora',
                symbol: null,
                valueMinor: 250_000,
                valueDate: '2027-01-02',
                missingQuote: false,
                missingRate: false,
                replaces: null
            },
            {
                kind: 'position',
                id: usdPositionId,
                name: 'Vanguard S&P 500',
                symbol: 'VOO',
                valueMinor: null,
                valueDate: '2027-01-02',
                missingQuote: false,
                missingRate: true,
                replaces: null
            }
        ]);
    });
});

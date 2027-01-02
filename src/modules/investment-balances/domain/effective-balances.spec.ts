import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { HoldingSnapshot, HoldingTarget } from '../../portfolio/services/holding-groups.service';
import { InvestmentBalance } from '../validation/investment-balances.schemas';
import { resolveEffectiveBalances } from './effective-balances';
import { BalanceRecord } from './investment-balances.types';

const POS_1000: HoldingSnapshot = { kind: 'position', quantity: '1000', averagePrice: null };
const POS_1500: HoldingSnapshot = { kind: 'position', quantity: '1500', averagePrice: null };

function makeRecord(overrides: Partial<InvestmentBalance>, snapshot: HoldingSnapshot | null = null): BalanceRecord {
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
            valueMinor: 3_000_000,
            valueDate: '2027-01-02',
            replaces: null,
            ...overrides
        },
        snapshot
    };
}

describe('resolveEffectiveBalances', () => {
    it('projects the target current group and omits absent, stale or group-total-suppressed replacements', () => {
        const movedId = IdUtil.newId();
        const staleId = IdUtil.newId();
        const coveredId = IdUtil.newId();
        const goneId = IdUtil.newId();

        const standalone = makeRecord({ group: 'crypto', name: 'BTC', valueMinor: 400_000 });
        const rfTotal = makeRecord({ group: 'fixed_income', isGroupTotal: true, valueMinor: 5_000_000 });
        const moved = makeRecord({ group: 'stocks', replaces: { kind: 'position', id: movedId } }, POS_1000);
        const stale = makeRecord({ group: 'stocks', replaces: { kind: 'position', id: staleId } }, POS_1000);
        const covered = makeRecord({ group: 'stocks', replaces: { kind: 'position', id: coveredId } }, POS_1000);
        const gone = makeRecord({ group: 'stocks', replaces: { kind: 'position', id: goneId } }, POS_1000);

        const targets: HoldingTarget[] = [
            { kind: 'position', id: movedId, group: 'real_estate_funds', name: 'HGLG11', symbol: 'HGLG11', snapshot: POS_1000 },
            { kind: 'position', id: staleId, group: 'stocks', name: 'ITUB4', symbol: 'ITUB4', snapshot: POS_1500 },
            { kind: 'position', id: coveredId, group: 'fixed_income', name: 'IMAB11', symbol: 'IMAB11', snapshot: POS_1000 }
        ];

        const resolved = resolveEffectiveBalances([standalone, rfTotal, moved, stale, covered, gone], targets);

        expect(resolved).toEqual([
            { balance: standalone.balance, target: null },
            { balance: rfTotal.balance, target: null },
            { balance: { ...moved.balance, group: 'real_estate_funds' }, target: targets[0] }
        ]);
    });
});

import { describe, expect, it } from 'vitest';
import { positionSnapshotOf, sameHoldingSnapshot, titleSnapshotOf } from './holding-snapshot';

describe('holding snapshot', () => {
    it('normalizes decimal strings for positions and compares quantity and averagePrice', () => {
        const baseline = positionSnapshotOf('1000.0000000000', '28.50000000');

        expect(baseline).toEqual({ kind: 'position', quantity: '1000', averagePrice: '28.5' });
        expect(sameHoldingSnapshot(baseline, positionSnapshotOf('1000', '28.5'))).toBe(true);
        expect(sameHoldingSnapshot(baseline, positionSnapshotOf('1500', '28.5'))).toBe(false);
        expect(sameHoldingSnapshot(baseline, positionSnapshotOf('1000', '29'))).toBe(false);
        expect(sameHoldingSnapshot(baseline, positionSnapshotOf('1000', null))).toBe(false);
        expect(sameHoldingSnapshot(null, baseline)).toBe(false);
    });

    it('compares appliedMinor, appliedAt and currency for fixed-income titles and rejects cross-kind matches', () => {
        const title = titleSnapshotOf(1_000_000, '2026-01-10', 'BRL');

        expect(sameHoldingSnapshot(title, titleSnapshotOf(1_000_000, '2026-01-10', 'BRL'))).toBe(true);
        expect(sameHoldingSnapshot(title, titleSnapshotOf(2_000_000, '2026-01-10', 'BRL'))).toBe(false);
        expect(sameHoldingSnapshot(title, titleSnapshotOf(1_000_000, '2026-01-11', 'BRL'))).toBe(false);
        expect(sameHoldingSnapshot(title, titleSnapshotOf(1_000_000, '2026-01-10', 'USD'))).toBe(false);
        expect(sameHoldingSnapshot(title, positionSnapshotOf('100', null))).toBe(false);
        expect(sameHoldingSnapshot(positionSnapshotOf('100', null), title)).toBe(false);
    });
});

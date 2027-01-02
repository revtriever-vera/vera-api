import { decimalStringOf } from '../../../shared/utils/decimal.util';
import { HoldingSnapshot } from './holding-groups.types';
import { HOLDING_KINDS } from './portfolio.types';

export function positionSnapshotOf(quantity: string, averagePrice: string | null): HoldingSnapshot {
    return {
        kind: HOLDING_KINDS.position,
        quantity: decimalStringOf(quantity),
        averagePrice: averagePrice === null ? null : decimalStringOf(averagePrice)
    };
}

export function titleSnapshotOf(appliedMinor: number, appliedAt: string, currency: string): HoldingSnapshot {
    return {
        kind: HOLDING_KINDS.fixedIncome,
        appliedMinor,
        appliedAt,
        currency
    };
}

export function sameHoldingSnapshot(left: HoldingSnapshot | null, right: HoldingSnapshot): boolean {
    if (left === null) {
        return false;
    }
    if (left.kind === HOLDING_KINDS.position) {
        return right.kind === HOLDING_KINDS.position && left.quantity === right.quantity && left.averagePrice === right.averagePrice;
    }
    return (
        right.kind === HOLDING_KINDS.fixedIncome &&
        left.appliedMinor === right.appliedMinor &&
        left.appliedAt === right.appliedAt &&
        left.currency === right.currency
    );
}

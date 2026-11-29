import Decimal from 'decimal.js';
import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { AverageCostError, AverageCostResult, affectsPosition, applyOperations, sortOperations } from './average-cost';
import { BalanceState, CostOperation, OPERATION_KINDS, OperationKind } from './investment-operations.types';

export interface HistoryState {
    readonly balance: BalanceState | null;
    readonly costKnown: boolean;
    readonly bonusCostKnown: boolean;
}

export type HistoryResult = { readonly ok: true; readonly state: HistoryState } | { readonly ok: false; readonly error: AverageCostError };

const EMPTY: HistoryState = { balance: null, costKnown: true, bonusCostKnown: true };

function isUnpriced(operation: CostOperation, kind: OperationKind): boolean {
    return operation.kind === kind && operation.unitPrice === null && !DecimalUtil.of(operation.quantity).isZero();
}

function asRecorded(operation: CostOperation): CostOperation {
    return { ...operation, historyOnly: false, dayTrade: false };
}

function nextState(state: HistoryState, operation: CostOperation, balance: BalanceState | null): HistoryState {
    if (balance === null) {
        return EMPTY;
    }
    return {
        balance,
        costKnown: state.costKnown && !isUnpriced(operation, OPERATION_KINDS.buy),
        bonusCostKnown: state.bonusCostKnown && !isUnpriced(operation, OPERATION_KINDS.bonus)
    };
}

export function replayHistory(operations: readonly CostOperation[], until: string | null): HistoryResult {
    let state: HistoryState = EMPTY;
    for (const operation of sortOperations(operations)) {
        if (until !== null && operation.tradeDate > until) {
            return { ok: true, state };
        }
        const result: AverageCostResult = applyOperations(state.balance, [asRecorded(operation)]);
        if (!result.ok) {
            return result;
        }
        state = nextState(state, operation, result.balance);
    }
    return { ok: true, state };
}

export function changesPosition(kind: OperationKind): boolean {
    return affectsPosition({ kind, dayTrade: false, historyOnly: false });
}

export function sameQuantity(left: string, right: string): boolean {
    return DecimalUtil.of(left).eq(right);
}

export function samePriceToCents(left: string | null, right: string | null): boolean {
    if (left === null || right === null) {
        return left === right;
    }
    return DecimalUtil.of(left)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .eq(DecimalUtil.of(right).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
}

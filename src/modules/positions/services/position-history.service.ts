import { Injectable } from '@nestjs/common';
import { BalanceState, CostOperation } from '../domain/investment-operations.types';
import { changesPosition, HistoryResult, replayHistory, samePriceToCents, sameQuantity } from '../domain/position-history';
import { LedgerOperation } from './investment-operations-reader.service';

export type { BalanceState } from '../domain/investment-operations.types';
export type { HistoryResult, HistoryState } from '../domain/position-history';

function costOperationOf(operation: LedgerOperation): CostOperation {
    return {
        kind: operation.kind,
        tradeDate: operation.tradeDate,
        lineNumber: operation.lineNumber,
        quantity: operation.quantity,
        unitPrice: operation.unitPrice,
        feesMinor: operation.feesMinor,
        currency: operation.currency,
        dayTrade: false,
        historyOnly: false
    };
}

function held(balance: BalanceState | null): BalanceState | null {
    return balance === null || sameQuantity(balance.quantity, '0') ? null : balance;
}

@Injectable()
export class PositionHistoryService {
    public replay(operations: readonly LedgerOperation[], until: string | null): HistoryResult {
        return replayHistory(operations.map(costOperationOf), until);
    }

    public changesPosition(operation: LedgerOperation): boolean {
        return changesPosition(operation.kind);
    }

    public matches(replayed: BalanceState | null, current: BalanceState | null): boolean {
        const left: BalanceState | null = held(replayed);
        const right: BalanceState | null = held(current);
        if (left === null || right === null) {
            return left === right;
        }
        return sameQuantity(left.quantity, right.quantity) && samePriceToCents(left.averagePrice, right.averagePrice);
    }
}

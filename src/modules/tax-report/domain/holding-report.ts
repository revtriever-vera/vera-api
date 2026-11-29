import type { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import type { BalanceState, HistoryResult, HistoryState, PositionHistoryService } from '../../positions/services/position-history.service';
import { DecimalUtil, toMinor } from '../../../shared/utils/decimal.util';
import {
    CurrentHolding,
    DatedHolding,
    HOLDING_STATUSES,
    HoldingOrigin,
    ReportedAsset,
    ReportWindow,
    STATUS_REASONS,
    StatusReason,
    HoldingReport
} from './tax-report.types';

export type PositionHistory = Pick<PositionHistoryService, 'replay' | 'matches' | 'changesPosition'>;

export interface HoldingInput {
    readonly asset: ReportedAsset;
    readonly operations: readonly LedgerOperation[];
    readonly current: BalanceState | null;
    readonly window: ReportWindow;
}

interface Replayed {
    readonly full: HistoryState;
    readonly previous: HistoryState;
    readonly current: HistoryState;
}

function costOf(balance: BalanceState | null, currency: string): number | null {
    if (balance === null) {
        return 0;
    }
    if (balance.averagePrice === null) {
        return null;
    }
    return toMinor(DecimalUtil.of(balance.quantity).mul(balance.averagePrice).toFixed(), currency);
}

function isHeld(balance: BalanceState | null): balance is BalanceState {
    return balance !== null && !DecimalUtil.of(balance.quantity).isZero();
}

function todayOf(current: BalanceState | null, currency: string): CurrentHolding | null {
    if (!isHeld(current)) {
        return null;
    }
    return { quantity: DecimalUtil.of(current.quantity).toFixed(), costMinor: costOf(current, currency) };
}

function datedOf(date: string, state: HistoryState, currency: string): DatedHolding {
    return {
        date,
        quantity: state.balance?.quantity ?? '0',
        costMinor: state.costKnown && state.bonusCostKnown ? costOf(state.balance, currency) : null
    };
}

function originOf(operations: readonly LedgerOperation[], until: string): HoldingOrigin {
    const dates: string[] = operations
        .map((operation: LedgerOperation): string => operation.tradeDate)
        .filter((date: string): boolean => date <= until)
        .toSorted((left: string, right: string): number => left.localeCompare(right));
    return { operationsCount: dates.length, firstTradeDate: dates[0] ?? null, lastTradeDate: dates.at(-1) ?? null };
}

function stateOf(result: HistoryResult): HistoryState | null {
    return result.ok ? result.state : null;
}

function replayAll(history: PositionHistory, operations: readonly LedgerOperation[], window: ReportWindow): Replayed | null {
    const full: HistoryState | null = stateOf(history.replay(operations, null));
    const previous: HistoryState | null = stateOf(history.replay(operations, window.previousDate));
    const current: HistoryState | null = stateOf(history.replay(operations, window.currentDate));
    if (full === null || previous === null || current === null) {
        return null;
    }
    return { full, previous, current };
}

function reasonOf(history: PositionHistory, replayed: Replayed, current: BalanceState | null): StatusReason | null {
    if (!history.matches(replayed.full.balance, current)) {
        return STATUS_REASONS.positionMismatch;
    }
    const states: HistoryState[] = [replayed.full, replayed.previous, replayed.current];
    if (!states.every((state: HistoryState): boolean => state.costKnown)) {
        return STATUS_REASONS.unknownCost;
    }
    return states.every((state: HistoryState): boolean => state.bonusCostKnown) ? null : STATUS_REASONS.bonusCost;
}

function tradedInYear(operations: readonly LedgerOperation[], window: ReportWindow): boolean {
    return operations.some(
        (operation: LedgerOperation): boolean => operation.tradeDate > window.previousDate && operation.tradeDate <= window.currentDate
    );
}

function belongsToYear(input: HoldingInput, positionOperations: readonly LedgerOperation[], replayed: Replayed): boolean {
    return isHeld(replayed.previous.balance) || isHeld(replayed.current.balance) || tradedInYear(positionOperations, input.window);
}

function identityOf(asset: ReportedAsset): Pick<HoldingReport, 'assetId' | 'symbol' | 'name' | 'kind'> {
    return { assetId: asset.id, symbol: asset.symbol, name: asset.name, kind: asset.kind };
}

function withoutHistory(input: HoldingInput): HoldingReport | null {
    if (!isHeld(input.current)) {
        return null;
    }
    return {
        ...identityOf(input.asset),
        previous: null,
        current: null,
        today: todayOf(input.current, input.asset.currency),
        status: HOLDING_STATUSES.noHistory,
        reason: null,
        operationsCount: 0,
        firstTradeDate: null,
        lastTradeDate: null
    };
}

function brokenHistory(input: HoldingInput, positionOperations: readonly LedgerOperation[]): HoldingReport {
    return {
        ...identityOf(input.asset),
        previous: null,
        current: null,
        today: todayOf(input.current, input.asset.currency),
        status: HOLDING_STATUSES.incompleteHistory,
        reason: STATUS_REASONS.sellExceedsPosition,
        ...originOf(positionOperations, input.window.currentDate)
    };
}

function replayedHolding(
    input: HoldingInput,
    positionOperations: readonly LedgerOperation[],
    replayed: Replayed,
    reason: StatusReason | null
): HoldingReport {
    const currency: string = input.asset.currency;
    return {
        ...identityOf(input.asset),
        previous: datedOf(input.window.previousDate, replayed.previous, currency),
        current: datedOf(input.window.currentDate, replayed.current, currency),
        today: todayOf(input.current, currency),
        status: reason === null ? HOLDING_STATUSES.verified : HOLDING_STATUSES.incompleteHistory,
        reason,
        ...originOf(positionOperations, input.window.currentDate)
    };
}

export function holdingReportOf(history: PositionHistory, input: HoldingInput): HoldingReport | null {
    const positionOperations: LedgerOperation[] = input.operations.filter((operation: LedgerOperation): boolean =>
        history.changesPosition(operation)
    );
    if (positionOperations.length === 0) {
        return withoutHistory(input);
    }
    const replayed: Replayed | null = replayAll(history, positionOperations, input.window);
    if (replayed === null) {
        return brokenHistory(input, positionOperations);
    }
    if (!belongsToYear(input, positionOperations, replayed)) {
        return null;
    }
    return replayedHolding(input, positionOperations, replayed, reasonOf(history, replayed, input.current));
}

import Decimal from 'decimal.js';
import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { applyOperations, sortOperations } from '../domain/average-cost';
import { BalanceState, FAILURE_REASONS, FailureReason, OPERATION_KINDS, OperationInput } from '../domain/investment-operations.types';
import { QUANTITY_SCALE } from '../domain/position-merge';

export interface ResolvedOperation {
    readonly raw: OperationInput;
    readonly effective: OperationInput;
}

export interface OperationFailure {
    readonly lineNumber: number;
    readonly tradeDate: string;
    readonly reason: FailureReason;
}

export interface LaterMove {
    readonly kind: string;
    readonly tradeDate: string;
    readonly lineNumber: number;
    readonly quantity: string;
}

export interface Evaluation {
    readonly resolved: readonly ResolvedOperation[];
    readonly balance: BalanceState | null;
    readonly failures: readonly OperationFailure[];
    readonly emptied: boolean;
}

const NO_FACTOR: string = '1';
const FACTOR_PRECISION: number = 40;

function eventKey(operation: OperationInput): string {
    return `${operation.tradeDate}|${operation.kind}`;
}

function signedQuantity(operation: OperationInput): Decimal {
    const quantity: Decimal = DecimalUtil.of(operation.quantity);
    return operation.direction === 'debit' ? quantity.neg() : quantity;
}

function netOfEvents(operations: readonly OperationInput[]): Map<string, Decimal> {
    const nets: Map<string, Decimal> = new Map();
    for (const operation of operations) {
        if (operation.direction !== null) {
            nets.set(eventKey(operation), (nets.get(eventKey(operation)) ?? DecimalUtil.of(0)).add(signedQuantity(operation)));
        }
    }
    return nets;
}

function factorOf(kind: string, held: Decimal, net: Decimal): Decimal | null {
    const total: Decimal = held.add(net);
    if (held.lte(0) || total.lte(0) || net.isZero()) {
        return null;
    }
    if (kind === OPERATION_KINDS.split) {
        return net.gt(0) ? total.div(held) : null;
    }
    return net.lt(0) ? held.div(total) : null;
}

function withQuantity(operation: OperationInput, quantity: string): OperationInput {
    return { ...operation, quantity, direction: null };
}

function failureOf(operation: OperationInput, reason: FailureReason): OperationFailure {
    return { lineNumber: operation.lineNumber, tradeDate: operation.tradeDate, reason };
}

interface Cursor {
    balance: BalanceState | null;
    emptied: boolean;
    readonly resolved: ResolvedOperation[];
    readonly failures: OperationFailure[];
    readonly resolvedEvents: Set<string>;
    readonly stored: readonly LaterMove[];
}

interface ResolvedEvent {
    readonly applied: OperationInput;
    readonly stored: OperationInput;
}

type Undo = (quantity: Decimal, amount: Decimal) => Decimal;

const UNDO: Readonly<Partial<Record<string, Undo>>> = {
    [OPERATION_KINDS.buy]: (quantity: Decimal, amount: Decimal): Decimal => quantity.sub(amount),
    [OPERATION_KINDS.sell]: (quantity: Decimal, amount: Decimal): Decimal => quantity.add(amount),
    [OPERATION_KINDS.bonus]: (quantity: Decimal, amount: Decimal): Decimal => quantity.sub(amount),
    [OPERATION_KINDS.split]: (quantity: Decimal, amount: Decimal): Decimal => (amount.isZero() ? quantity : quantity.div(amount)),
    [OPERATION_KINDS.reverseSplit]: (quantity: Decimal, amount: Decimal): Decimal => (amount.isZero() ? quantity : quantity.mul(amount))
};

function undoMove(quantity: Decimal, move: LaterMove): Decimal {
    const undo: Undo | undefined = UNDO[move.kind];
    return undo === undefined ? quantity : undo(quantity, DecimalUtil.of(move.quantity));
}

function heldOnEventDate(held: Decimal, stored: readonly LaterMove[], tradeDate: string): Decimal {
    const later: LaterMove[] = sortOperations(stored.filter((move: LaterMove): boolean => move.tradeDate > tradeDate)).reverse();
    const before: Decimal = later.reduce((quantity: Decimal, move: LaterMove): Decimal => undoMove(quantity, move), held);
    return before.gt(0) ? before : held;
}

function rounded(factor: Decimal): string {
    return factor.toDecimalPlaces(FACTOR_PRECISION, Decimal.ROUND_HALF_UP).toFixed();
}

function resolveEvent(cursor: Cursor, operation: OperationInput, nets: ReadonlyMap<string, Decimal>): ResolvedEvent | null {
    const key: string = eventKey(operation);
    if (cursor.resolvedEvents.has(key)) {
        const neutral: OperationInput = withQuantity(operation, NO_FACTOR);
        return { applied: neutral, stored: neutral };
    }
    const held: Decimal = DecimalUtil.of(cursor.balance?.quantity ?? 0);
    const net: Decimal = nets.get(key) ?? DecimalUtil.of(0);
    const factor: Decimal | null = factorOf(operation.kind, held, net);
    const onEventDate: Decimal | null = factorOf(operation.kind, heldOnEventDate(held, cursor.stored, operation.tradeDate), net);
    if (factor === null) {
        cursor.failures.push(failureOf(operation, FAILURE_REASONS.eventFactor));
        return null;
    }
    cursor.resolvedEvents.add(key);
    return { applied: withQuantity(operation, rounded(factor)), stored: withQuantity(operation, rounded(onEventDate ?? factor)) };
}

function storedAs(effective: OperationInput, original: OperationInput): OperationInput {
    if (original.direction === null) {
        return effective;
    }
    const rounded: string = DecimalUtil.of(effective.quantity).toDecimalPlaces(QUANTITY_SCALE, Decimal.ROUND_HALF_UP).toFixed();
    return { ...effective, quantity: rounded };
}

function resolvedOf(cursor: Cursor, operation: OperationInput, nets: ReadonlyMap<string, Decimal>): ResolvedEvent | null {
    return operation.direction === null ? { applied: operation, stored: operation } : resolveEvent(cursor, operation, nets);
}

function step(cursor: Cursor, operation: OperationInput, nets: ReadonlyMap<string, Decimal>): void {
    const event: ResolvedEvent | null = resolvedOf(cursor, operation, nets);
    if (event === null) {
        return;
    }
    const result: ReturnType<typeof applyOperations> = applyOperations(cursor.balance, [event.applied]);
    if (!result.ok) {
        cursor.failures.push(failureOf(operation, FAILURE_REASONS.sellExceedsPosition));
        return;
    }
    cursor.balance = result.balance;
    cursor.emptied = cursor.emptied || result.balance === null;
    cursor.resolved.push({ raw: operation, effective: storedAs(event.stored, operation) });
}

export function evaluateOperations(
    before: BalanceState | null,
    group: readonly OperationInput[],
    stored: readonly LaterMove[]
): Evaluation {
    const cursor: Cursor = { balance: before, emptied: false, resolved: [], failures: [], resolvedEvents: new Set(), stored };
    const nets: Map<string, Decimal> = netOfEvents(group);
    for (const operation of sortOperations(group)) {
        step(cursor, operation, nets);
    }
    return { resolved: cursor.resolved, balance: cursor.balance, failures: cursor.failures, emptied: cursor.emptied };
}

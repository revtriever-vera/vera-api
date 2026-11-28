import Decimal from 'decimal.js';
import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { DatedQuantity, HISTORY_OPERATION_KINDS, HolderLine, QuantityOperation } from './history-rebuild.types';

const QUANTITY_SCALE: number = 10;
const ZERO_TOLERANCE: string = '0.0000000001';

type Step = (quantity: Decimal, amount: Decimal) => Decimal;

function multiply(quantity: Decimal, factor: Decimal): Decimal {
    return factor.isZero() ? quantity : quantity.mul(factor);
}

function divide(quantity: Decimal, factor: Decimal): Decimal {
    return factor.isZero() ? quantity : quantity.div(factor);
}

function addBonus(quantity: Decimal, received: Decimal): Decimal {
    return quantity.lte(0) ? quantity : quantity.add(received);
}

const FORWARD: Readonly<Record<string, Step>> = {
    [HISTORY_OPERATION_KINDS.buy]: (quantity: Decimal, amount: Decimal): Decimal => quantity.add(amount),
    [HISTORY_OPERATION_KINDS.sell]: (quantity: Decimal, amount: Decimal): Decimal => quantity.sub(amount),
    [HISTORY_OPERATION_KINDS.split]: multiply,
    [HISTORY_OPERATION_KINDS.reverseSplit]: divide,
    [HISTORY_OPERATION_KINDS.bonus]: addBonus
};

const BACKWARD: Readonly<Record<string, Step>> = {
    [HISTORY_OPERATION_KINDS.buy]: (quantity: Decimal, amount: Decimal): Decimal => quantity.sub(amount),
    [HISTORY_OPERATION_KINDS.sell]: (quantity: Decimal, amount: Decimal): Decimal => quantity.add(amount),
    [HISTORY_OPERATION_KINDS.split]: divide,
    [HISTORY_OPERATION_KINDS.reverseSplit]: multiply,
    [HISTORY_OPERATION_KINDS.bonus]: (quantity: Decimal, amount: Decimal): Decimal => quantity.sub(amount)
};

export function sortedOperations(operations: readonly QuantityOperation[]): QuantityOperation[] {
    return [...operations].sort((left: QuantityOperation, right: QuantityOperation): number => {
        if (left.tradeDate !== right.tradeDate) {
            return left.tradeDate < right.tradeDate ? -1 : 1;
        }
        return left.lineNumber - right.lineNumber;
    });
}

function applyStep(steps: Readonly<Record<string, Step>>, quantity: Decimal, operation: QuantityOperation): Decimal {
    const step: Step | undefined = steps[operation.kind];
    return step === undefined ? quantity : step(quantity, DecimalUtil.of(operation.quantity));
}

export function forwardQuantity(operations: readonly QuantityOperation[], date: string): Decimal {
    return sortedOperations(operations)
        .filter((operation: QuantityOperation): boolean => operation.tradeDate <= date)
        .reduce((quantity: Decimal, operation: QuantityOperation): Decimal => applyStep(FORWARD, quantity, operation), DecimalUtil.of(0));
}

export function backwardQuantity(current: string, operations: readonly QuantityOperation[], date: string): Decimal {
    return sortedOperations(operations)
        .filter((operation: QuantityOperation): boolean => operation.tradeDate > date)
        .reverse()
        .reduce(
            (quantity: Decimal, operation: QuantityOperation): Decimal => applyStep(BACKWARD, quantity, operation),
            DecimalUtil.of(current)
        );
}

function settled(raw: Decimal): DatedQuantity {
    const rounded: Decimal = raw.toDecimalPlaces(QUANTITY_SCALE, Decimal.ROUND_HALF_UP);
    if (rounded.abs().lt(ZERO_TOLERANCE)) {
        return { quantity: '0', notClosing: false };
    }
    return rounded.isNegative() ? { quantity: '0', notClosing: true } : { quantity: rounded.toFixed(), notClosing: false };
}

export function lineQuantityOn(line: HolderLine, date: string): DatedQuantity {
    const raw: Decimal =
        date >= line.createdOn ? backwardQuantity(line.quantity, line.operations, date) : forwardQuantity(line.operations, date);
    return settled(raw);
}

export function assetQuantityOn(lines: readonly HolderLine[], date: string): DatedQuantity {
    return lines.reduce(
        (total: DatedQuantity, line: HolderLine): DatedQuantity => {
            const own: DatedQuantity = lineQuantityOn(line, date);
            return {
                quantity: DecimalUtil.of(total.quantity).add(own.quantity).toFixed(),
                notClosing: total.notClosing || own.notClosing
            };
        },
        { quantity: '0', notClosing: false }
    );
}

import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { InvestmentOperationDomain } from '../domain/investment-operation.domain';
import {
    INCOME_KINDS,
    IncomeKind,
    InvestmentOperation,
    OPERATION_KINDS,
    OperationKind,
    STORED_UNKNOWN_PRICE
} from '../domain/investment-operations.types';
import { normalizeDecimal } from '../domain/quantity';

export interface OperationRecord {
    readonly assetId: string;
    readonly kind: string;
    readonly tradeDate: string;
    readonly settlementDate: string | null;
    readonly quantity: string;
    readonly grossMinor: number;
    readonly feesMinor: number;
    readonly withheldTaxMinor: number | null;
    readonly currency: string;
    readonly grossBrlMinor: number | null;
    readonly appliedToPosition: boolean;
}

export interface LedgerOperation {
    readonly id: string;
    readonly assetId: string;
    readonly holderUserId: string | null;
    readonly kind: OperationKind;
    readonly incomeKind: IncomeKind | null;
    readonly tradeDate: string;
    readonly settlementDate: string | null;
    readonly lineNumber: number;
    readonly quantity: string;
    readonly unitPrice: string | null;
    readonly grossMinor: number;
    readonly feesMinor: number;
    readonly withheldTaxMinor: number | null;
    readonly currency: string;
    readonly grossBrlMinor: number | null;
    readonly appliedToPosition: boolean;
}

const OPERATION_KIND_VALUES: ReadonlySet<string> = new Set<string>(Object.values(OPERATION_KINDS));
const INCOME_KIND_VALUES: ReadonlySet<string> = new Set<string>(Object.values(INCOME_KINDS));

function isOperationKind(value: string): value is OperationKind {
    return OPERATION_KIND_VALUES.has(value);
}

function isIncomeKind(value: string): value is IncomeKind {
    return INCOME_KIND_VALUES.has(value);
}

function incomeKindOf(value: string | null): IncomeKind | null {
    return value !== null && isIncomeKind(value) ? value : null;
}

function knownPrice(stored: string): string | null {
    const price: string = normalizeDecimal(stored);
    return price === STORED_UNKNOWN_PRICE ? null : price;
}

function ledgerOf(operation: InvestmentOperation, kind: OperationKind): LedgerOperation {
    return {
        ...recordOf(operation),
        id: operation.id,
        holderUserId: operation.holderUserId,
        kind,
        incomeKind: incomeKindOf(operation.incomeKind),
        lineNumber: operation.lineNumber,
        unitPrice: knownPrice(operation.unitPrice)
    };
}

function recordOf(operation: InvestmentOperation): OperationRecord {
    return {
        assetId: operation.assetId,
        kind: operation.kind,
        tradeDate: DateUtil.onlyLocalDateString(operation.tradeDate),
        settlementDate: operation.settlementDate === null ? null : DateUtil.onlyLocalDateString(operation.settlementDate),
        quantity: normalizeDecimal(operation.quantity),
        grossMinor: Number(operation.grossMinor),
        feesMinor: Number(operation.feesMinor),
        withheldTaxMinor: operation.withheldTaxMinor === null ? null : Number(operation.withheldTaxMinor),
        currency: operation.currency,
        grossBrlMinor: operation.grossBrlMinor === null ? null : Number(operation.grossBrlMinor),
        appliedToPosition: operation.appliedToPosition
    };
}

@Injectable()
export class InvestmentOperationsReaderService {
    public constructor(private readonly operations: InvestmentOperationDomain) {}

    public async tradedBetween(from: string, to: string): Promise<OperationRecord[]> {
        const rows: InvestmentOperation[] = await this.operations.listTradedBetween(from, to);
        return rows.map(recordOf);
    }

    public async ledger(): Promise<LedgerOperation[]> {
        const rows: InvestmentOperation[] = await this.operations.listEverything();
        return rows.flatMap((row: InvestmentOperation): LedgerOperation[] => (isOperationKind(row.kind) ? [ledgerOf(row, row.kind)] : []));
    }

    public async hasHistory(): Promise<boolean> {
        return this.operations.hasAny();
    }
}

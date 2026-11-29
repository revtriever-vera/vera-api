import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { InvestmentOperationDomain } from '../domain/investment-operation.domain';
import { affectsPosition } from '../domain/average-cost';
import { InvestmentOperation, OPERATION_KINDS, OperationKind } from '../domain/investment-operations.types';
import { normalizeDecimal } from '../domain/quantity';

export interface OperationRecord {
    readonly assetId: string;
    readonly holderUserId: string | null;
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

export interface HistoryOperation {
    readonly assetId: string;
    readonly holderUserId: string | null;
    readonly kind: string;
    readonly tradeDate: string;
    readonly lineNumber: number;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly currency: string;
    readonly countsForQuantity: boolean;
}

export interface AllOperations {
    readonly history: HistoryOperation[];
    readonly records: OperationRecord[];
}

const KNOWN_KINDS: ReadonlySet<string> = new Set<string>(Object.values(OPERATION_KINDS));

function isOperationKind(kind: string): kind is OperationKind {
    return KNOWN_KINDS.has(kind);
}

function historyOf(operation: InvestmentOperation): HistoryOperation {
    return {
        assetId: operation.assetId,
        holderUserId: operation.holderUserId,
        kind: operation.kind,
        tradeDate: DateUtil.onlyLocalDateString(operation.tradeDate),
        lineNumber: operation.lineNumber,
        quantity: normalizeDecimal(operation.quantity),
        unitPrice: normalizeDecimal(operation.unitPrice),
        currency: operation.currency,
        countsForQuantity:
            operation.appliedToPosition &&
            isOperationKind(operation.kind) &&
            affectsPosition({ kind: operation.kind, dayTrade: operation.dayTrade, historyOnly: false })
    };
}

function recordOf(operation: InvestmentOperation): OperationRecord {
    return {
        assetId: operation.assetId,
        holderUserId: operation.holderUserId,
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

    public async incomeTradedBetween(from: string, to: string): Promise<OperationRecord[]> {
        const rows: InvestmentOperation[] = await this.operations.listKindTradedBetween(OPERATION_KINDS.income, from, to);
        return rows.map(recordOf);
    }

    public async firstTradeDate(): Promise<string | null> {
        return this.operations.firstTradeDate();
    }

    public async firstIncomeDate(): Promise<string | null> {
        return this.operations.firstKindTradeDate(OPERATION_KINDS.income);
    }

    public async historyOperations(): Promise<HistoryOperation[]> {
        const rows: InvestmentOperation[] = await this.operations.listEvery();
        return rows.map(historyOf);
    }

    public async allOperations(): Promise<AllOperations> {
        const rows: InvestmentOperation[] = await this.operations.listEvery();
        return { history: rows.map(historyOf), records: rows.map(recordOf) };
    }

    public async hasHistory(): Promise<boolean> {
        return this.operations.hasAny();
    }
}

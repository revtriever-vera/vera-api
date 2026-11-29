import type { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import type { BalanceState } from '../../positions/services/position-history.service';
import { descriptionOf } from './asset-description';
import { declarationCodeOf } from './declaration-codes';
import { holdingReportOf, PositionHistory } from './holding-report';
import { incomeByHolder, NO_INCOME } from './income-report';
import { saleMonthsByHolder } from './sale-months';
import {
    DeclarationCode,
    DeclarationCodesTable,
    FromStatementItem,
    HeldElsewhere,
    HolderIncome,
    HoldingReport,
    PayerAsset,
    ReportedAsset,
    ReportWindow,
    SaleMonth,
    TaxReportAsset,
    TaxReportHolder
} from './tax-report.types';

export interface HeldPosition {
    readonly assetId: string;
    readonly holderUserId: string | null;
    readonly quantity: string;
    readonly averagePrice: string | null;
}

export interface ReportInput {
    readonly window: ReportWindow;
    readonly assets: ReadonlyMap<string, ReportedAsset>;
    readonly operations: readonly LedgerOperation[];
    readonly positions: readonly HeldPosition[];
    readonly codes: DeclarationCodesTable;
    readonly elsewhere: readonly HeldElsewhere[];
    readonly payers: ReadonlyMap<string, PayerAsset>;
}

interface Subject {
    readonly holderUserId: string | null;
    readonly assetId: string;
}

interface Entry {
    readonly holderUserId: string | null;
    readonly asset: TaxReportAsset;
}

const KEY_SEPARATOR: string = '|';

function keyOf(subject: Subject): string {
    return `${subject.holderUserId ?? ''}${KEY_SEPARATOR}${subject.assetId}`;
}

function operationsBySubject(operations: readonly LedgerOperation[]): Map<string, LedgerOperation[]> {
    const grouped: Map<string, LedgerOperation[]> = new Map();
    for (const operation of operations) {
        const key: string = keyOf(operation);
        grouped.set(key, [...(grouped.get(key) ?? []), operation]);
    }
    return grouped;
}

function subjectsOf(input: ReportInput): Map<string, Subject> {
    const subjects: Map<string, Subject> = new Map();
    for (const subject of [...input.positions, ...input.operations]) {
        if (input.assets.has(subject.assetId)) {
            subjects.set(keyOf(subject), { holderUserId: subject.holderUserId, assetId: subject.assetId });
        }
    }
    return subjects;
}

function compareHolders(left: TaxReportHolder, right: TaxReportHolder): number {
    if (left.holderUserId === right.holderUserId) {
        return 0;
    }
    if (left.holderUserId === null || right.holderUserId === null) {
        return left.holderUserId === null ? -1 : 1;
    }
    return left.holderUserId < right.holderUserId ? -1 : 1;
}

function compareAssets(left: TaxReportAsset, right: TaxReportAsset): number {
    return left.symbol.localeCompare(right.symbol) || left.assetId.localeCompare(right.assetId);
}

function compareItems(left: FromStatementItem, right: FromStatementItem): number {
    return left.reason.localeCompare(right.reason) || left.label.localeCompare(right.label);
}

function itemOf(held: HeldElsewhere): FromStatementItem {
    return { label: held.label, institution: held.institution, reason: held.reason };
}

interface HolderFacts {
    readonly incomes: ReadonlyMap<string | null, HolderIncome>;
    readonly sales: ReadonlyMap<string | null, SaleMonth[]>;
}

function emptyHolder(holderUserId: string | null): TaxReportHolder {
    return { holderUserId, assets: [], fromStatements: [], income: NO_INCOME, saleMonths: [] };
}

function grouped(entries: readonly Entry[], input: ReportInput): TaxReportHolder[] {
    const facts: HolderFacts = { incomes: incomeByHolder({ ...input, codes: input.codes.income }), sales: saleMonthsByHolder(input) };
    const byHolder: Map<string | null, TaxReportHolder> = new Map();
    const holderOf = (holderUserId: string | null): TaxReportHolder => {
        const known: TaxReportHolder = byHolder.get(holderUserId) ?? emptyHolder(holderUserId);
        byHolder.set(holderUserId, known);
        return known;
    };
    for (const entry of entries) {
        holderOf(entry.holderUserId).assets.push(entry.asset);
    }
    for (const held of input.elsewhere) {
        holderOf(held.holderUserId).fromStatements.push(itemOf(held));
    }
    for (const holderUserId of [...facts.incomes.keys(), ...facts.sales.keys()]) {
        holderOf(holderUserId);
    }
    return [...byHolder.values()].map((holder: TaxReportHolder): TaxReportHolder => finished(holder, facts)).toSorted(compareHolders);
}

function finished(holder: TaxReportHolder, facts: HolderFacts): TaxReportHolder {
    return {
        holderUserId: holder.holderUserId,
        assets: holder.assets.toSorted(compareAssets),
        fromStatements: holder.fromStatements.toSorted(compareItems),
        income: facts.incomes.get(holder.holderUserId) ?? NO_INCOME,
        saleMonths: facts.sales.get(holder.holderUserId) ?? []
    };
}

function declaredOf(asset: ReportedAsset, report: HoldingReport, input: ReportInput): TaxReportAsset {
    const code: DeclarationCode | null = declarationCodeOf(asset, input.codes);
    return {
        ...report,
        group: code?.group ?? null,
        code: code?.code ?? null,
        issuerCnpj: asset.issuerCnpj,
        description: descriptionOf(asset, report.previous, report.current, input.window.year)
    };
}

function positionsBySubject(positions: readonly HeldPosition[]): Map<string, BalanceState> {
    return new Map(
        positions.map((position: HeldPosition): [string, BalanceState] => [
            keyOf(position),
            { quantity: position.quantity, averagePrice: position.averagePrice }
        ])
    );
}

export function holdersOf(history: PositionHistory, input: ReportInput): TaxReportHolder[] {
    const operations: Map<string, LedgerOperation[]> = operationsBySubject(input.operations);
    const positions: Map<string, BalanceState> = positionsBySubject(input.positions);
    const entries: Entry[] = [];
    for (const [key, subject] of subjectsOf(input)) {
        const asset: ReportedAsset | undefined = input.assets.get(subject.assetId);
        const report: HoldingReport | null =
            asset === undefined
                ? null
                : holdingReportOf(history, {
                      asset,
                      operations: operations.get(key) ?? [],
                      current: positions.get(key) ?? null,
                      window: input.window
                  });
        if (asset !== undefined && report !== null) {
            entries.push({ holderUserId: subject.holderUserId, asset: declaredOf(asset, report, input) });
        }
    }
    return grouped(entries, input);
}

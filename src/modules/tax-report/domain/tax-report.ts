import type { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import type { BalanceState } from '../../positions/services/position-history.service';
import { holdingReportOf, PositionHistory } from './holding-report';
import { ReportedAsset, ReportWindow, TaxReportAsset, TaxReportHolder } from './tax-report.types';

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

function grouped(entries: readonly Entry[]): TaxReportHolder[] {
    const byHolder: Map<string | null, TaxReportAsset[]> = new Map();
    for (const entry of entries) {
        byHolder.set(entry.holderUserId, [...(byHolder.get(entry.holderUserId) ?? []), entry.asset]);
    }
    return [...byHolder.entries()]
        .map(([holderUserId, assets]: [string | null, TaxReportAsset[]]): TaxReportHolder => ({
            holderUserId,
            assets: assets.toSorted(compareAssets)
        }))
        .toSorted(compareHolders);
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
        const report: TaxReportAsset | null =
            asset === undefined
                ? null
                : holdingReportOf(history, {
                      asset,
                      operations: operations.get(key) ?? [],
                      current: positions.get(key) ?? null,
                      window: input.window
                  });
        if (report !== null) {
            entries.push({ holderUserId: subject.holderUserId, asset: report });
        }
    }
    return grouped(entries);
}

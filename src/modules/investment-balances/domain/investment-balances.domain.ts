import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';
import { HoldingSnapshot, sameHoldingSnapshot } from '../../portfolio/services/holding-groups.service';
import { InvestmentBalanceChangesRepository } from '../repositories/investment-balance-changes.repository';
import {
    BalanceBatchEntry,
    BalanceInsert,
    BalanceReversePatch,
    InvestmentBalancesRepository
} from '../repositories/investment-balances.repository';
import {
    BalanceBatchWrite,
    BalanceFields,
    BalanceInverse,
    balanceInverseSchema,
    BalanceRemoval,
    BalanceUndoRef,
    BalanceUndoResult,
    BalanceWrite,
    BatchUndoBalance,
    CorrectBalanceDto,
    InvestmentBalance,
    ReplacedTarget,
    SetGroupTotalDto
} from '../validation/investment-balances.schemas';
import { balanceOf, fieldsOf, recordOf, snapshotColumnsOf, snapshotOf } from './balance.mapper';
import {
    InvestmentBalanceDateInFutureError,
    InvestmentBalanceEmptyBatchError,
    InvestmentBalanceGroupTotalActiveError,
    InvestmentBalanceNotFoundError
} from './investment-balances.errors';
import { BalanceChangeRow, BalanceGroup, BalanceRecord, BalanceRow, BalanceSource, ReplacedKind } from './investment-balances.types';

export type PendingBalanceChange = { readonly balanceId: string } & BalanceInverse;

export interface BalanceInsertInput {
    readonly group: BalanceGroup;
    readonly valueMinor: number;
    readonly name?: string | null;
    readonly bank?: string | null;
    readonly product?: string | null;
    readonly uncertain?: boolean;
    readonly replaces?: ReplacedTarget | null;
    readonly snapshot?: HoldingSnapshot | null;
}

export interface BatchBalanceInsertInput {
    readonly group: BalanceGroup;
    readonly valueMinor: number;
    readonly valueDate: string;
    readonly name?: string | null;
    readonly bank?: string | null;
    readonly product?: string | null;
    readonly uncertain?: boolean;
}

export interface RequestBalanceRecord {
    readonly id: string;
    readonly changeId: string;
    readonly group: BalanceGroup;
    readonly valueMinor: number;
    readonly valueDate: string;
    readonly deleted: boolean;
}

export type BalanceUndoTarget = BalanceUndoRef | BatchUndoBalance;

export interface HoldingReplacementInput extends BalanceInsertInput {
    readonly replaces: ReplacedTarget;
    readonly snapshot: HoldingSnapshot;
}

export interface GroupTotalHoldingRef {
    readonly kind: ReplacedKind;
    readonly id: string;
    readonly snapshot: HoldingSnapshot;
}

export interface GroupTotalDomainWrite extends BalanceWrite {
    readonly replacedRecords: BalanceRecord[];
}

export function resolveBalanceDate(valueDate: string | undefined, today: string): string {
    if (valueDate !== undefined && valueDate > today) {
        throw new InvestmentBalanceDateInFutureError(valueDate);
    }
    return valueDate ?? today;
}

function skipped(balanceId: string): BalanceUndoResult {
    return { revertedIds: [], skippedIds: [balanceId] };
}

function requireBalance(row: BalanceRow | null): BalanceRow {
    if (!row) {
        throw new InvestmentBalanceNotFoundError();
    }
    return row;
}

function nextFieldsOf(previous: BalanceFields, input: CorrectBalanceDto, valueDate: string): BalanceFields {
    return {
        name: input.name === undefined ? previous.name : input.name,
        bank: input.bank === undefined ? previous.bank : input.bank,
        product: input.product === undefined ? previous.product : input.product,
        uncertain: input.uncertain ?? false,
        valueMinor: input.valueMinor,
        valueDate
    };
}

function sameFields(left: BalanceFields, right: BalanceFields): boolean {
    return (
        left.name === right.name &&
        left.bank === right.bank &&
        left.product === right.product &&
        left.uncertain === right.uncertain &&
        left.valueMinor === right.valueMinor &&
        left.valueDate === right.valueDate
    );
}

function pendingKindOf(change: BalanceChangeRow | undefined, row: BalanceRow): BalanceInverse['kind'] | null {
    if (change?.inverse === undefined || change.inverse === null) {
        return null;
    }
    if (change.balanceId !== row.id || change.changeId !== row.changeId) {
        return null;
    }
    const parsed: BalanceInverse = balanceInverseSchema.parse(change.inverse);
    if (parsed.kind === 'insert' && parsed.balanceIds !== undefined && parsed.balanceIds.length > 1) {
        return null;
    }
    return parsed.kind;
}

function isPendingWrite(change: BalanceChangeRow | undefined, row: BalanceRow): boolean {
    const kind: BalanceInverse['kind'] | null = pendingKindOf(change, row);
    return kind === 'insert' || kind === 'correct';
}

function insertFieldsOf(input: BalanceInsertInput, valueDate: string, source: BalanceSource, isGroupTotal: boolean): BalanceInsert {
    return {
        group: input.group,
        name: input.name ?? null,
        bank: input.bank ?? null,
        product: input.product ?? null,
        valueMinor: input.valueMinor,
        valueDate,
        uncertain: input.uncertain ?? false,
        source,
        isGroupTotal,
        replacesKind: input.replaces?.kind ?? null,
        replacesId: input.replaces?.id ?? null,
        ...snapshotColumnsOf(input.snapshot ?? null)
    };
}

function replacementPatchOf(
    next: BalanceFields,
    group: BalanceGroup,
    snapshot: HoldingSnapshot,
    changeId: string
): BalanceReversePatch & { readonly changeId: string } {
    return { ...next, group, ...snapshotColumnsOf(snapshot), changeId };
}

function belongsToGroupTotal(record: BalanceRecord, group: BalanceGroup, holdingsByKey: ReadonlyMap<string, HoldingSnapshot>): boolean {
    const { balance, snapshot } = record;
    if (balance.replaces === null) {
        return balance.group === group;
    }
    const current: HoldingSnapshot | undefined = holdingsByKey.get(`${balance.replaces.kind}:${balance.replaces.id}`);
    return current !== undefined && sameHoldingSnapshot(snapshot, current);
}

function supersededIdsForGroup(
    records: readonly BalanceRecord[],
    group: BalanceGroup,
    holdingsInGroup: readonly GroupTotalHoldingRef[]
): string[] {
    const holdingsByKey: ReadonlyMap<string, HoldingSnapshot> = new Map<string, HoldingSnapshot>(
        holdingsInGroup.map((item: GroupTotalHoldingRef): [string, HoldingSnapshot] => [`${item.kind}:${item.id}`, item.snapshot])
    );
    return records
        .filter((record: BalanceRecord): boolean => belongsToGroupTotal(record, group, holdingsByKey))
        .map((record: BalanceRecord): string => record.balance.id);
}

function reversePatchOf(inverse: Extract<BalanceInverse, { readonly kind: 'correct' }>): BalanceReversePatch {
    return {
        ...inverse.previous,
        ...(inverse.previousGroup === undefined ? {} : { group: inverse.previousGroup }),
        ...(inverse.previousSnapshot === undefined ? {} : snapshotColumnsOf(inverse.previousSnapshot))
    };
}

function sameIdSet(expected: readonly string[], received: readonly string[]): boolean {
    const receivedSet: ReadonlySet<string> = new Set(received);
    if (expected.length !== received.length || receivedSet.size !== expected.length) {
        return false;
    }
    return expected.every((id: string): boolean => receivedSet.has(id));
}

function requestedIdsOf(undo: BalanceUndoTarget): readonly string[] {
    return 'balanceIds' in undo ? undo.balanceIds : [undo.balanceId];
}

function changeIdsOf(change: BalanceChangeRow, inverse: BalanceInverse): readonly string[] {
    return inverse.kind === 'insert' && inverse.balanceIds !== undefined ? inverse.balanceIds : [change.balanceId];
}

function requestRecordOf(row: BalanceRow): RequestBalanceRecord {
    const balance: InvestmentBalance = balanceOf(row);
    return {
        id: balance.id,
        changeId: row.changeId,
        group: balance.group,
        valueMinor: balance.valueMinor,
        valueDate: balance.valueDate,
        deleted: row.deletedAt !== null
    };
}

function batchEntriesOf(items: readonly BatchBalanceInsertInput[], source: BalanceSource): BalanceBatchEntry[] {
    return items.map((item: BatchBalanceInsertInput): BalanceBatchEntry => ({
        id: IdUtil.newId(),
        fields: insertFieldsOf({ ...item, replaces: null, snapshot: null }, item.valueDate, source, false)
    }));
}

function orderedBalancesOf(entries: readonly BalanceBatchEntry[], rows: readonly BalanceRow[]): InvestmentBalance[] {
    const byId: ReadonlyMap<string, BalanceRow> = new Map<string, BalanceRow>(
        rows.map((row: BalanceRow): [string, BalanceRow] => [row.id, row])
    );
    return entries.flatMap((entry: BalanceBatchEntry): InvestmentBalance[] => {
        const row: BalanceRow | undefined = byId.get(entry.id);
        return row === undefined ? [] : [balanceOf(row)];
    });
}

interface ExpectedGroupTotal {
    readonly group: BalanceGroup;
    readonly valueMinor: number;
    readonly valueDate: string;
    readonly source: BalanceSource;
}

interface PendingTotalMatch {
    readonly row: BalanceRow;
    readonly inverse: NonNullable<BalanceChangeRow['inverse']>;
}

interface ReusedGroupTotal {
    readonly balance: InvestmentBalance;
    readonly undo: BalanceUndoRef;
    readonly replacedIds: string[];
}

function matchesGroupTotal(row: BalanceRow, expected: ExpectedGroupTotal): boolean {
    return (
        row.isGroupTotal &&
        row.group === expected.group &&
        Number(row.valueMinor) === expected.valueMinor &&
        fieldsOf(row).valueDate === expected.valueDate &&
        row.source === expected.source
    );
}

function findPendingGroupTotal(
    change: BalanceChangeRow | undefined,
    activeRows: readonly BalanceRow[],
    supersededIds: readonly string[]
): PendingTotalMatch | null {
    if (change?.inverse === undefined || change.inverse === null) {
        return null;
    }
    if (supersededIds.length !== 1 || supersededIds[0] !== change.balanceId) {
        return null;
    }
    const row: BalanceRow | undefined = activeRows.find(
        (item: BalanceRow): boolean => item.id === change.balanceId && item.changeId === change.changeId
    );
    return row === undefined ? null : { row, inverse: change.inverse };
}

function pendingGroupTotalInsertOf(
    change: BalanceChangeRow | undefined,
    activeRows: readonly BalanceRow[],
    supersededIds: readonly string[],
    expected: ExpectedGroupTotal
): ReusedGroupTotal | null {
    const match: PendingTotalMatch | null = findPendingGroupTotal(change, activeRows, supersededIds);
    if (match === null || !matchesGroupTotal(match.row, expected)) {
        return null;
    }
    const parsed: BalanceInverse = balanceInverseSchema.parse(match.inverse);
    if (parsed.kind !== 'insert' || parsed.balanceIds !== undefined) {
        return null;
    }
    return {
        balance: balanceOf(match.row),
        undo: { balanceId: match.row.id, changeId: match.row.changeId },
        replacedIds: parsed.replacedIds
    };
}

@Injectable()
export class InvestmentBalancesDomain {
    public constructor(
        private readonly balances: InvestmentBalancesRepository,
        private readonly changes: InvestmentBalanceChangesRepository
    ) {}

    public async lockWrites(): Promise<void> {
        await this.changes.lockCompany();
    }

    public async list(): Promise<InvestmentBalance[]> {
        return (await this.balances.list()).map((row: BalanceRow): InvestmentBalance => balanceOf(row));
    }

    public async listRecords(): Promise<BalanceRecord[]> {
        return (await this.balances.list()).map((row: BalanceRow): BalanceRecord => recordOf(row));
    }

    public async findRecordById(id: string): Promise<BalanceRecord | null> {
        const row: BalanceRow | null = await this.balances.findById(id);
        return row === null ? null : recordOf(row);
    }

    public async hasAny(): Promise<boolean> {
        return (await this.balances.findOne({})) !== null;
    }

    public async pendingChange(): Promise<PendingBalanceChange | null> {
        const change: BalanceChangeRow | null = await this.changes.findOne({});
        if (change?.inverse === undefined || change.inverse === null) {
            return null;
        }
        return { balanceId: change.balanceId, ...balanceInverseSchema.parse(change.inverse) };
    }

    public async findByRequestId(requestId: string): Promise<RequestBalanceRecord[]> {
        const rows: BalanceRow[] = await this.balances.findByRequestIdWithDeleted(requestId);
        return rows.map((row: BalanceRow): RequestBalanceRecord => requestRecordOf(row));
    }

    public async insert(input: BalanceInsertInput, valueDate: string, source: BalanceSource): Promise<BalanceWrite> {
        await this.changes.lockCompany();
        return this.insertRow({ ...input, replaces: null, snapshot: null }, valueDate, source, false);
    }

    public async insertBatch(
        items: readonly BatchBalanceInsertInput[],
        source: BalanceSource,
        requestId: string | null = null
    ): Promise<BalanceBatchWrite> {
        const entries: BalanceBatchEntry[] = batchEntriesOf(items, source);
        const first: BalanceBatchEntry | undefined = entries[0];
        if (first === undefined) {
            throw new InvestmentBalanceEmptyBatchError();
        }
        await this.changes.lockCompany();
        const balanceIds: string[] = entries.map((entry: BalanceBatchEntry): string => entry.id);
        const undo: BalanceUndoRef = await this.begin(first.id, requestId ?? IdUtil.newId());
        const rows: BalanceRow[] = await this.balances.insertBatch(entries, undo.changeId, requestId);
        const inverse: BalanceInverse =
            balanceIds.length === 1 ? { kind: 'insert', replacedIds: [] } : { kind: 'insert', replacedIds: [], balanceIds };
        await this.changes.save(undo, inverse);
        return { balances: orderedBalancesOf(entries, rows), undo: { changeId: undo.changeId, balanceIds } };
    }

    public async replaceHolding(input: HoldingReplacementInput, valueDate: string, source: BalanceSource): Promise<BalanceWrite> {
        const existingChange: BalanceChangeRow | undefined = await this.changes.lockCompany();
        if (await this.balances.hasGroupTotal(input.group)) {
            throw new InvestmentBalanceGroupTotalActiveError(input.group);
        }
        const existing: BalanceRow | null = await this.balances.findByReplaces(input.replaces);
        if (existing === null) {
            return this.insertRow(input, valueDate, source, false);
        }
        if (!sameHoldingSnapshot(snapshotOf(existing), input.snapshot)) {
            await this.balances.retireStale(existing.id);
            return this.insertRow(input, valueDate, source, false);
        }
        return this.updateExistingReplacement(existing, existingChange, input, valueDate, input.group, input.snapshot);
    }

    public async setGroupTotal(
        input: SetGroupTotalDto,
        valueDate: string,
        source: BalanceSource,
        holdingsInGroup: readonly GroupTotalHoldingRef[] = []
    ): Promise<GroupTotalDomainWrite> {
        const existingChange: BalanceChangeRow | undefined = await this.changes.lockCompany();
        const activeRows: BalanceRow[] = await this.balances.list();
        const active: BalanceRecord[] = activeRows.map((row: BalanceRow): BalanceRecord => recordOf(row));
        const ids: string[] = supersededIdsForGroup(active, input.group, holdingsInGroup);
        const reused: ReusedGroupTotal | null = pendingGroupTotalInsertOf(existingChange, activeRows, ids, {
            group: input.group,
            valueMinor: input.valueMinor,
            valueDate,
            source
        });
        if (reused !== null) {
            return this.reuseGroupTotal(reused);
        }
        return this.insertGroupTotal(input, valueDate, source, ids);
    }

    public async correct(id: string, input: CorrectBalanceDto, valueDate: string): Promise<BalanceWrite> {
        const existingChange: BalanceChangeRow | undefined = await this.changes.lockCompany();
        const current: BalanceRow = requireBalance(await this.balances.findById(id));
        const previous: BalanceFields = fieldsOf(current);
        const next: BalanceFields = nextFieldsOf(previous, input, valueDate);
        if (sameFields(previous, next) && isPendingWrite(existingChange, current)) {
            return { balance: balanceOf(current), undo: { balanceId: current.id, changeId: current.changeId } };
        }
        return this.applyCorrection(current.id, previous, next);
    }

    public async correctReplacement(
        id: string,
        input: CorrectBalanceDto,
        valueDate: string,
        group: BalanceGroup,
        snapshot: HoldingSnapshot
    ): Promise<BalanceWrite> {
        const existingChange: BalanceChangeRow | undefined = await this.changes.lockCompany();
        if (await this.balances.hasGroupTotal(group)) {
            throw new InvestmentBalanceGroupTotalActiveError(group);
        }
        const current: BalanceRow = requireBalance(await this.balances.findById(id));
        return this.updateExistingReplacement(current, existingChange, input, valueDate, group, snapshot);
    }

    public async remove(id: string): Promise<BalanceRemoval> {
        await this.changes.lockCompany();
        const undo: BalanceUndoRef = await this.begin(id);
        requireBalance(await this.balances.discard(undo));
        await this.changes.save(undo, { kind: 'remove' });
        return { undo };
    }

    public async undo(undo: BalanceUndoTarget): Promise<BalanceUndoResult> {
        await this.changes.lockCompany();
        const requestedIds: readonly string[] = requestedIdsOf(undo);
        const change: BalanceChangeRow | undefined = await this.changes.lockByChangeId(undo.changeId);
        if (!change) {
            return { revertedIds: [], skippedIds: [...requestedIds] };
        }
        if (change.inverse === null) {
            return { revertedIds: [], skippedIds: [] };
        }
        const inverse: BalanceInverse = balanceInverseSchema.parse(change.inverse);
        const targetIds: readonly string[] = changeIdsOf(change, inverse);
        if (!sameIdSet(targetIds, requestedIds)) {
            return { revertedIds: [], skippedIds: [...requestedIds] };
        }
        const result: BalanceUndoResult = await this.reverse(change, inverse, targetIds);
        await this.changes.consume(change.id);
        return result;
    }

    private async updateExistingReplacement(
        current: BalanceRow,
        existingChange: BalanceChangeRow | undefined,
        input: CorrectBalanceDto,
        valueDate: string,
        group: BalanceGroup,
        snapshot: HoldingSnapshot
    ): Promise<BalanceWrite> {
        const previous: BalanceFields = fieldsOf(current);
        const next: BalanceFields = nextFieldsOf(previous, input, valueDate);
        const previousSnapshot: HoldingSnapshot | null = snapshotOf(current);
        if (sameFields(previous, next) && sameHoldingSnapshot(previousSnapshot, snapshot) && isPendingWrite(existingChange, current)) {
            return { balance: { ...balanceOf(current), group }, undo: { balanceId: current.id, changeId: current.changeId } };
        }
        const undo: BalanceUndoRef = await this.begin(current.id);
        const row: BalanceRow = requireBalance(
            await this.balances.update(current.id, replacementPatchOf(next, group, snapshot, undo.changeId))
        );
        await this.changes.save(undo, { kind: 'correct', previous, previousGroup: balanceOf(current).group, previousSnapshot });
        return { balance: balanceOf(row), undo };
    }

    private async reuseGroupTotal(reused: ReusedGroupTotal): Promise<GroupTotalDomainWrite> {
        const replacedRows: BalanceRow[] = await this.balances.findByIdsWithDeleted(reused.replacedIds);
        const replacedRecords: BalanceRecord[] = replacedRows.map((item: BalanceRow): BalanceRecord => recordOf(item));
        return { balance: reused.balance, undo: reused.undo, replacedRecords };
    }

    private async insertGroupTotal(
        input: SetGroupTotalDto,
        valueDate: string,
        source: BalanceSource,
        ids: readonly string[]
    ): Promise<GroupTotalDomainWrite> {
        const undo: BalanceUndoRef = await this.begin(IdUtil.newId());
        const replacedRows: BalanceRow[] = await this.balances.replaceByIds(ids, undo.changeId);
        const replacedIds: string[] = replacedRows.map((row: BalanceRow): string => row.id);
        const row: BalanceRow = await this.balances.insert(
            undo,
            insertFieldsOf({ group: input.group, valueMinor: input.valueMinor, replaces: null, snapshot: null }, valueDate, source, true)
        );
        await this.changes.save(undo, { kind: 'insert', replacedIds });
        const replacedRecords: BalanceRecord[] = replacedRows.map((item: BalanceRow): BalanceRecord => recordOf(item));
        return { balance: balanceOf(row), undo, replacedRecords };
    }

    private async insertRow(
        input: BalanceInsertInput,
        valueDate: string,
        source: BalanceSource,
        isGroupTotal: boolean
    ): Promise<BalanceWrite> {
        const undo: BalanceUndoRef = await this.begin(IdUtil.newId());
        const row: BalanceRow = await this.balances.insert(undo, insertFieldsOf(input, valueDate, source, isGroupTotal));
        await this.changes.save(undo, { kind: 'insert', replacedIds: [] });
        return { balance: balanceOf(row), undo };
    }

    private async applyCorrection(id: string, previous: BalanceFields, next: BalanceFields): Promise<BalanceWrite> {
        const undo: BalanceUndoRef = await this.begin(id);
        const row: BalanceRow = requireBalance(await this.balances.update(id, { ...next, changeId: undo.changeId }));
        await this.changes.save(undo, { kind: 'correct', previous });
        return { balance: balanceOf(row), undo };
    }

    private async begin(balanceId: string, changeId: string = IdUtil.newId()): Promise<BalanceUndoRef> {
        const undo: BalanceUndoRef = { balanceId, changeId };
        await this.changes.begin(undo);
        return undo;
    }

    private async reverse(change: BalanceChangeRow, inverse: BalanceInverse, targetIds: readonly string[]): Promise<BalanceUndoResult> {
        if (inverse.kind === 'remove') {
            return this.restore([change.balanceId], change.changeId);
        }
        if (inverse.kind === 'correct') {
            const reverted: boolean = await this.balances.reverseWrite(change, reversePatchOf(inverse));
            return reverted ? { revertedIds: [change.balanceId], skippedIds: [] } : skipped(change.balanceId);
        }
        return this.reverseInsert(targetIds, inverse.replacedIds, change.changeId);
    }

    private async reverseInsert(ids: readonly string[], replacedIds: readonly string[], changeId: string): Promise<BalanceUndoResult> {
        const revertedIds: string[] = await this.balances.discardBatch(ids, changeId);
        const reverted: ReadonlySet<string> = new Set(revertedIds);
        const skippedIds: string[] = ids.filter((id: string): boolean => !reverted.has(id));
        if (revertedIds.length === 0 || replacedIds.length === 0) {
            return { revertedIds, skippedIds };
        }
        const restored: BalanceUndoResult = await this.restore(replacedIds, changeId);
        return { revertedIds: [...revertedIds, ...restored.revertedIds], skippedIds: [...skippedIds, ...restored.skippedIds] };
    }

    private async restore(ids: readonly string[], changeId: string): Promise<BalanceUndoResult> {
        const revertedIds: string[] = await this.balances.restore(ids, changeId);
        const restored: Set<string> = new Set(revertedIds);
        return { revertedIds, skippedIds: ids.filter((id: string): boolean => !restored.has(id)) };
    }
}

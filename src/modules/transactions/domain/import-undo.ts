import { toCategoryOrigin, toDateString } from './transaction.mapper';
import { ImportReplaceConflictError } from './transactions.errors';
import {
    CATEGORY_ORIGINS,
    CategorizationOutcome,
    IMPORT_CHANGE_KINDS,
    IMPORT_STATUSES,
    IncomingTransaction,
    PreparedTransaction,
    RecordImportChangeInput,
    TRANSACTION_SOURCES,
    Transaction,
    TransactionImport,
    TransactionImportChange,
    TransactionPatch,
    TransactionSnapshot,
    TransactionSource
} from './transactions.types';

const ALL_SOURCES: readonly TransactionSource[] = Object.values(TRANSACTION_SOURCES);

export type RestorePlan =
    { readonly kind: 'skip' } | { readonly kind: 'noop' } | { readonly kind: 'restore'; readonly patch: TransactionPatch };

export type SplicePlan =
    | { readonly kind: 'keep' }
    | { readonly kind: 'repoint'; readonly beforeState: TransactionSnapshot; readonly categoryUpdated: boolean }
    | {
          readonly kind: 'promote';
          readonly beforeState: TransactionSnapshot;
          readonly categoryUpdated: boolean;
          readonly rowPatch: TransactionPatch | null;
          readonly changedContent: boolean;
          readonly repointFollowers: boolean;
      };

export interface HandoverPlan {
    readonly patch: TransactionPatch;
    readonly changedContent: boolean;
    readonly skipped: boolean;
}

export interface OwnedHandover {
    readonly row: Transaction;
    readonly nextOwner: TransactionImportChange;
    readonly later: readonly TransactionImportChange[];
}

export interface OwnedSplit {
    readonly toDeleteIds: readonly string[];
    readonly toHandOver: readonly OwnedHandover[];
}

export interface HandoverGroups {
    readonly bulkByImport: ReadonlyMap<string, readonly string[]>;
    readonly individual: readonly OwnedHandover[];
}

export function isInactiveImport(status: string): boolean {
    return status === IMPORT_STATUSES.undone || status === IMPORT_STATUSES.failed;
}

export function assertReplacementFile(current: TransactionImport, fileSha256: string): void {
    if (
        current.status !== IMPORT_STATUSES.completed ||
        current.isSample ||
        current.fileSha256 !== fileSha256 ||
        current.rows === 0 ||
        current.inserted !== current.rows
    ) {
        throw new ImportReplaceConflictError();
    }
}

function unchangedRow(row: Transaction, original: IncomingTransaction | undefined): boolean {
    return (
        original !== undefined &&
        row.categorySource !== CATEGORY_ORIGINS.user &&
        toDateString(row.date) === original.date &&
        Number(row.amountMinor) === original.amountMinor &&
        row.description === original.description.trim()
    );
}

export function assertReplacementRows(owned: readonly Transaction[], items: readonly IncomingTransaction[], count: number): void {
    const originals: Map<string, IncomingTransaction> = new Map(
        items.map((item: IncomingTransaction): [string, IncomingTransaction] => [item.externalId, item])
    );
    if (
        owned.length !== count ||
        items.length !== count ||
        originals.size !== count ||
        !owned.every((row: Transaction): boolean => unchangedRow(row, originals.get(row.externalId)))
    ) {
        throw new ImportReplaceConflictError();
    }
}

function toStoredSource(value: string): TransactionSource {
    return ALL_SOURCES.find((candidate: TransactionSource): boolean => candidate === value) ?? TRANSACTION_SOURCES.sample;
}

export function snapshotOfRow(row: Transaction): TransactionSnapshot {
    return {
        source: toStoredSource(row.source),
        externalId: row.externalId,
        date: toDateString(row.date),
        amountMinor: Number(row.amountMinor),
        description: row.description,
        normalizedDescription: row.normalizedDescription,
        counterpartyName: row.counterpartyName,
        counterpartyKey: row.counterpartyKey,
        providerCategoryId: row.providerCategoryId,
        installmentNumber: row.installmentNumber,
        installmentTotal: row.installmentTotal,
        categoryId: row.categoryId,
        categorySource: toCategoryOrigin(row.categorySource),
        ruleId: row.ruleId
    };
}

export function updatedSnapshotOf(
    source: TransactionSource,
    row: Transaction,
    item: PreparedTransaction,
    outcome: CategorizationOutcome | undefined
): TransactionSnapshot {
    return {
        source,
        externalId: item.externalId,
        date: item.date,
        amountMinor: item.amountMinor,
        description: item.description,
        normalizedDescription: item.normalizedDescription,
        counterpartyName: item.counterpartyName,
        counterpartyKey: item.counterpartyKey,
        providerCategoryId: item.providerCategoryId,
        installmentNumber: item.installmentNumber,
        installmentTotal: item.installmentTotal,
        categoryId: outcome === undefined ? row.categoryId : outcome.categoryId,
        categorySource: outcome === undefined ? toCategoryOrigin(row.categorySource) : outcome.source,
        ruleId: outcome === undefined ? row.ruleId : outcome.ruleId
    };
}

export function matchedSnapshotOf(source: TransactionSource, item: PreparedTransaction, matched: Transaction): TransactionSnapshot {
    return {
        source,
        externalId: item.externalId,
        date: item.date,
        amountMinor: item.amountMinor,
        description: item.description,
        normalizedDescription: item.normalizedDescription,
        counterpartyName: item.counterpartyName,
        counterpartyKey: item.counterpartyKey,
        providerCategoryId: item.providerCategoryId,
        installmentNumber: item.installmentNumber,
        installmentTotal: item.installmentTotal,
        categoryId: matched.categoryId,
        categorySource: toCategoryOrigin(matched.categorySource),
        ruleId: matched.ruleId
    };
}

export function isVisibleImportUpdate(change: RecordImportChangeInput): boolean {
    if (change.kind !== IMPORT_CHANGE_KINDS.updated) {
        return false;
    }
    const before: TransactionSnapshot = change.beforeState;
    const after: TransactionSnapshot = change.afterState;
    return (
        before.amountMinor !== after.amountMinor ||
        before.date !== after.date ||
        before.description !== after.description ||
        before.categoryId !== after.categoryId
    );
}

function coreContentMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return (
        toDateString(row.date) === snapshot.date &&
        Number(row.amountMinor) === snapshot.amountMinor &&
        row.description === snapshot.description &&
        row.normalizedDescription === snapshot.normalizedDescription
    );
}

function extraContentMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return (
        row.counterpartyName === snapshot.counterpartyName &&
        row.counterpartyKey === snapshot.counterpartyKey &&
        row.providerCategoryId === snapshot.providerCategoryId &&
        row.installmentNumber === snapshot.installmentNumber &&
        row.installmentTotal === snapshot.installmentTotal
    );
}

export function contentMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return coreContentMatches(row, snapshot) && extraContentMatches(row, snapshot);
}

export function categoryMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return row.categoryId === snapshot.categoryId && row.categorySource === snapshot.categorySource && row.ruleId === snapshot.ruleId;
}

export function snapshotCategoriesEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return left.categoryId === right.categoryId && left.categorySource === right.categorySource && left.ruleId === right.ruleId;
}

function coreSnapshotContentEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return (
        left.date === right.date &&
        left.amountMinor === right.amountMinor &&
        left.description === right.description &&
        left.normalizedDescription === right.normalizedDescription
    );
}

function extraSnapshotsEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return (
        left.counterpartyName === right.counterpartyName &&
        left.counterpartyKey === right.counterpartyKey &&
        left.providerCategoryId === right.providerCategoryId &&
        left.installmentNumber === right.installmentNumber &&
        left.installmentTotal === right.installmentTotal
    );
}

export function snapshotContentEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return coreSnapshotContentEqual(left, right) && extraSnapshotsEqual(left, right);
}

export function snapshotsEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return left.source === right.source && left.externalId === right.externalId && snapshotContentEqual(left, right);
}

function contentPatchOf(snapshot: TransactionSnapshot): TransactionPatch {
    return {
        date: snapshot.date,
        amountMinor: snapshot.amountMinor,
        description: snapshot.description,
        normalizedDescription: snapshot.normalizedDescription,
        counterpartyName: snapshot.counterpartyName,
        counterpartyKey: snapshot.counterpartyKey,
        providerCategoryId: snapshot.providerCategoryId,
        installmentNumber: snapshot.installmentNumber,
        installmentTotal: snapshot.installmentTotal
    };
}

function identityPatchOf(row: Transaction, target: TransactionSnapshot, externalIdTaken: boolean): TransactionPatch {
    const sourcePatch: TransactionPatch = target.source === row.source ? {} : { source: target.source };
    const canChangeId: boolean = target.externalId !== row.externalId && !externalIdTaken;
    return canChangeId ? { ...sourcePatch, externalId: target.externalId } : sourcePatch;
}

function isBeforeCategoryValid(
    before: TransactionSnapshot,
    activeCategories: ReadonlySet<string>,
    activeRules: ReadonlyMap<string, string>
): boolean {
    if (before.categoryId !== null && !activeCategories.has(before.categoryId)) {
        return false;
    }
    return before.ruleId === null || activeRules.get(before.ruleId) === before.categoryId;
}

function categoryRestorePatch(
    row: Transaction,
    change: TransactionImportChange,
    activeCategories: ReadonlySet<string>,
    activeRules: ReadonlyMap<string, string>
): TransactionPatch {
    if (!change.categoryUpdated || row.categorySource === CATEGORY_ORIGINS.user || !categoryMatches(row, change.afterState)) {
        return {};
    }
    const before: TransactionSnapshot = change.beforeState;
    if (!isBeforeCategoryValid(before, activeCategories, activeRules)) {
        return { categoryId: null, categorySource: CATEGORY_ORIGINS.none, ruleId: null };
    }
    return { categoryId: before.categoryId, categorySource: before.categorySource, ruleId: before.ruleId };
}

function categoryPatchChangesRow(row: Transaction, patch: TransactionPatch): boolean {
    if (patch.categorySource === undefined) {
        return false;
    }
    return row.categoryId !== patch.categoryId || row.categorySource !== patch.categorySource || row.ruleId !== patch.ruleId;
}

export function planRestore(
    row: Transaction,
    change: TransactionImportChange,
    activeCategories: ReadonlySet<string>,
    activeRules: ReadonlyMap<string, string>,
    externalIdTaken: boolean
): RestorePlan {
    if (!contentMatches(row, change.afterState)) {
        return { kind: 'skip' };
    }
    const categoryPatch: TransactionPatch = categoryRestorePatch(row, change, activeCategories, activeRules);
    const identityPatch: TransactionPatch = identityPatchOf(row, change.beforeState, externalIdTaken);
    const contentSame: boolean = contentMatches(row, change.beforeState);
    const identitySame: boolean = Object.keys(identityPatch).length === 0;
    const categoryUnchanged: boolean = !categoryPatchChangesRow(row, categoryPatch);
    if (contentSame && identitySame && categoryUnchanged) {
        return { kind: 'noop' };
    }
    return { kind: 'restore', patch: { ...contentPatchOf(change.beforeState), ...identityPatch, ...categoryPatch } };
}

export function repointedBeforeState(targetBefore: TransactionSnapshot, newState: TransactionSnapshot): TransactionSnapshot {
    return {
        ...newState,
        categoryId: targetBefore.categoryId,
        categorySource: targetBefore.categorySource,
        ruleId: targetBefore.ruleId
    };
}

interface SplicedBefore {
    readonly beforeState: TransactionSnapshot;
    readonly categoryUpdated: boolean;
}

function noPatchPromotion(spliced: SplicedBefore, repointFollowers: boolean): Extract<SplicePlan, { readonly kind: 'promote' }> {
    return { kind: 'promote', ...spliced, rowPatch: null, changedContent: false, repointFollowers };
}

function planMatchedPromotion(
    row: Transaction,
    change: TransactionImportChange,
    nextChange: TransactionImportChange,
    spliced: SplicedBefore,
    hasLaterUpdate: boolean,
    externalIdTaken: boolean
): Extract<SplicePlan, { readonly kind: 'promote' }> {
    if (snapshotsEqual(change.afterState, nextChange.afterState)) {
        return noPatchPromotion(spliced, false);
    }
    if (hasLaterUpdate || !contentMatches(row, change.afterState)) {
        return noPatchPromotion(spliced, hasLaterUpdate);
    }
    const identityPatch: TransactionPatch = identityPatchOf(row, nextChange.afterState, externalIdTaken);
    return {
        kind: 'promote',
        ...spliced,
        rowPatch: { ...contentPatchOf(nextChange.afterState), ...identityPatch },
        changedContent: !contentMatches(row, nextChange.afterState),
        repointFollowers: true
    };
}

export function planSplice(
    row: Transaction,
    change: TransactionImportChange,
    nextChange: TransactionImportChange,
    hasLaterUpdate: boolean,
    externalIdTaken: boolean
): SplicePlan {
    if (!snapshotContentEqual(nextChange.beforeState, change.afterState)) {
        return { kind: 'keep' };
    }
    const sameCategory: boolean = snapshotCategoriesEqual(nextChange.beforeState, change.afterState);
    const beforeState: TransactionSnapshot = sameCategory
        ? change.beforeState
        : repointedBeforeState(nextChange.beforeState, change.beforeState);
    if (nextChange.kind === IMPORT_CHANGE_KINDS.updated) {
        const categoryUpdated: boolean = sameCategory ? nextChange.categoryUpdated || change.categoryUpdated : nextChange.categoryUpdated;
        return { kind: 'repoint', beforeState, categoryUpdated };
    }
    const categoryUpdated: boolean = sameCategory ? change.categoryUpdated : false;
    return planMatchedPromotion(row, change, nextChange, { beforeState, categoryUpdated }, hasLaterUpdate, externalIdTaken);
}

function planMatchedHandover(
    row: Transaction,
    nextOwner: TransactionImportChange,
    base: TransactionPatch,
    externalIdTaken: boolean
): HandoverPlan {
    if (snapshotsEqual(nextOwner.beforeState, nextOwner.afterState)) {
        return { patch: base, changedContent: false, skipped: false };
    }
    if (!contentMatches(row, nextOwner.beforeState)) {
        return { patch: base, changedContent: false, skipped: true };
    }
    const identityPatch: TransactionPatch = identityPatchOf(row, nextOwner.afterState, externalIdTaken);
    return {
        patch: { ...base, ...contentPatchOf(nextOwner.afterState), ...identityPatch },
        changedContent: !contentMatches(row, nextOwner.afterState),
        skipped: false
    };
}

export function planHandover(
    row: Transaction,
    nextOwner: TransactionImportChange,
    hasLaterUpdate: boolean,
    externalIdTaken: boolean
): HandoverPlan {
    const base: TransactionPatch = { importId: nextOwner.importId };
    if (hasLaterUpdate) {
        return { patch: base, changedContent: false, skipped: false };
    }
    if (nextOwner.kind === IMPORT_CHANGE_KINDS.updated) {
        const identityPatch: TransactionPatch = identityPatchOf(row, nextOwner.afterState, externalIdTaken);
        return { patch: { ...base, ...identityPatch }, changedContent: false, skipped: false };
    }
    return planMatchedHandover(row, nextOwner, base, externalIdTaken);
}

export function groupChangesByTransaction(
    changes: readonly TransactionImportChange[],
    excludeImportId: string | null
): Map<string, TransactionImportChange[]> {
    const grouped: Map<string, TransactionImportChange[]> = new Map<string, TransactionImportChange[]>();
    for (const change of changes) {
        if (change.importId === excludeImportId) {
            continue;
        }
        const list: TransactionImportChange[] = grouped.get(change.transactionId) ?? [];
        list.push(change);
        grouped.set(change.transactionId, list);
    }
    return grouped;
}

export function splitOwnedRows(
    ownedRows: readonly Transaction[],
    followersByTx: ReadonlyMap<string, readonly TransactionImportChange[]>
): OwnedSplit {
    const toDeleteIds: string[] = [];
    const toHandOver: OwnedHandover[] = [];
    for (const row of ownedRows) {
        const [nextOwner, ...later]: readonly TransactionImportChange[] = followersByTx.get(row.id) ?? [];
        if (nextOwner === undefined) {
            toDeleteIds.push(row.id);
            continue;
        }
        toHandOver.push({ row, nextOwner, later });
    }
    return { toDeleteIds, toHandOver };
}

function isBulkHandover(item: OwnedHandover): boolean {
    if (item.row.source !== item.nextOwner.afterState.source || item.row.externalId !== item.nextOwner.afterState.externalId) {
        return false;
    }
    if (item.nextOwner.kind === IMPORT_CHANGE_KINDS.updated) {
        return true;
    }
    return snapshotsEqual(item.nextOwner.beforeState, item.nextOwner.afterState);
}

export function splitHandovers(items: readonly OwnedHandover[]): HandoverGroups {
    const bulkByImport: Map<string, string[]> = new Map<string, string[]>();
    const individual: OwnedHandover[] = [];
    for (const item of items) {
        if (!isBulkHandover(item)) {
            individual.push(item);
            continue;
        }
        const importId: string = item.nextOwner.importId;
        const ids: string[] = bulkByImport.get(importId) ?? [];
        ids.push(item.row.id);
        bulkByImport.set(importId, ids);
    }
    return { bulkByImport, individual };
}

export function countHandoversByImport(items: readonly OwnedHandover[]): Map<string, number> {
    const counts: Map<string, number> = new Map<string, number>();
    for (const item of items) {
        const importId: string = item.nextOwner.importId;
        counts.set(importId, (counts.get(importId) ?? 0) + 1);
    }
    return counts;
}

export function hasLaterUpdate(later: readonly TransactionImportChange[]): boolean {
    return later.some((entry: TransactionImportChange): boolean => entry.kind === IMPORT_CHANGE_KINDS.updated);
}

export function followersToRepoint(
    laterFollowers: readonly TransactionImportChange[],
    expectedBeforeState: TransactionSnapshot
): TransactionImportChange[] {
    const targets: TransactionImportChange[] = [];
    for (const follower of laterFollowers) {
        if (!snapshotContentEqual(follower.beforeState, expectedBeforeState)) {
            break;
        }
        targets.push(follower);
        if (follower.kind === IMPORT_CHANGE_KINDS.updated) {
            break;
        }
    }
    return targets;
}

function linkFollowers(chain: readonly TransactionImportChange[], followersById: Map<string, TransactionImportChange[]>): void {
    for (const [index, entry] of chain.entries()) {
        const rest: TransactionImportChange[] = chain.slice(index + 1);
        if (rest.length > 0) {
            followersById.set(entry.id, rest);
        }
    }
}

export function followersMapOf(chainByTx: ReadonlyMap<string, readonly TransactionImportChange[]>): Map<string, TransactionImportChange[]> {
    const followersById: Map<string, TransactionImportChange[]> = new Map<string, TransactionImportChange[]>();
    for (const chain of chainByTx.values()) {
        linkFollowers(chain, followersById);
    }
    return followersById;
}

export function collectHandoverExternalIds(items: readonly OwnedHandover[]): string[] {
    const ids: string[] = [];
    for (const item of items) {
        if (item.nextOwner.afterState.externalId !== item.row.externalId) {
            ids.push(item.nextOwner.afterState.externalId);
        }
    }
    return ids;
}

export function collectRestoreExternalIds(
    changes: readonly TransactionImportChange[],
    followersById: ReadonlyMap<string, readonly TransactionImportChange[]>
): string[] {
    const ids: string[] = [];
    for (const change of changes) {
        const next: TransactionImportChange | undefined = followersById.get(change.id)?.[0];
        if (next === undefined && change.beforeState.externalId !== change.afterState.externalId) {
            ids.push(change.beforeState.externalId);
            continue;
        }
        if (next?.kind === IMPORT_CHANGE_KINDS.matched && next.afterState.externalId !== change.afterState.externalId) {
            ids.push(next.afterState.externalId);
        }
    }
    return ids;
}

export function externalIdOwnerMap(rows: readonly Transaction[]): Map<string, string> {
    return new Map<string, string>(rows.map((row: Transaction): [string, string] => [row.externalId, row.id]));
}

export function isExternalIdTaken(owners: ReadonlyMap<string, string>, externalId: string, rowId: string): boolean {
    const ownerId: string | undefined = owners.get(externalId);
    return ownerId !== undefined && ownerId !== rowId;
}

export function updateTakenOwners(takenOwners: Map<string, string>, row: Transaction, patch: TransactionPatch): void {
    if (patch.externalId === undefined || patch.externalId === row.externalId) {
        return;
    }
    takenOwners.delete(row.externalId);
    takenOwners.set(patch.externalId, row.id);
}

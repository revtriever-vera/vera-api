import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { Page } from '../../../shared/pagination/pagination.types';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { chunkOf } from '../domain/collections';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { HandoverPlan, RestorePlan, planHandover, planRestore, snapshotsEqual } from '../domain/import-undo';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { toImportView } from '../domain/transaction.mapper';
import {
    FinancialAccount,
    FinishImportInput,
    IMPORT_CHANGE_KINDS,
    IMPORT_LIST_PAGE_SIZE,
    IMPORT_STATUSES,
    INGESTION_CHUNK_SIZE,
    ImportView,
    RecordImportInput,
    Transaction,
    TransactionImport,
    TransactionImportChange,
    TransactionPatch,
    UndoImportResult
} from '../domain/transactions.types';
import { TransactionsChangedService } from './transactions-changed.service';

export type { FinishImportInput, ImportView, RecordImportInput, UndoImportResult };
export type { ImportChannel } from '../domain/transactions.types';
export { IMPORT_CHANNELS } from '../domain/transactions.types';

const EMPTY_UNDO: UndoImportResult = { removed: 0, restored: 0, skipped: [] };

interface OwnedHandover {
    readonly row: Transaction;
    readonly followers: readonly TransactionImportChange[];
}

interface OwnedSplit {
    readonly toDeleteIds: readonly string[];
    readonly toHandOver: readonly OwnedHandover[];
}

interface ChangeOutcome {
    readonly restored: number;
    readonly skippedId: string | null;
}

interface ChangeUndoContext {
    readonly txById: ReadonlyMap<string, Transaction>;
    readonly nextByChangeId: ReadonlyMap<string, TransactionImportChange>;
    readonly activeCategories: ReadonlySet<string>;
    readonly takenOwners: Map<string, string>;
}

function isInactiveImport(status: string): boolean {
    return status === IMPORT_STATUSES.undone || status === IMPORT_STATUSES.failed;
}

function groupChangesByTransaction(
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

function splitOwnedRows(
    ownedRows: readonly Transaction[],
    followersByTx: ReadonlyMap<string, readonly TransactionImportChange[]>
): OwnedSplit {
    const toDeleteIds: string[] = [];
    const toHandOver: OwnedHandover[] = [];
    for (const row of ownedRows) {
        const followers: readonly TransactionImportChange[] = followersByTx.get(row.id) ?? [];
        if (followers.length === 0) {
            toDeleteIds.push(row.id);
            continue;
        }
        toHandOver.push({ row, followers });
    }
    return { toDeleteIds, toHandOver };
}

function followersToRepoint(laterFollowers: readonly TransactionImportChange[]): TransactionImportChange[] {
    const targets: TransactionImportChange[] = [];
    for (const follower of laterFollowers) {
        targets.push(follower);
        if (follower.kind === IMPORT_CHANGE_KINDS.updated) {
            break;
        }
    }
    return targets;
}

function linkNextChanges(chain: readonly TransactionImportChange[], nextById: Map<string, TransactionImportChange>): void {
    for (const [index, entry] of chain.entries()) {
        const next: TransactionImportChange | undefined = chain[index + 1];
        if (next !== undefined) {
            nextById.set(entry.id, next);
        }
    }
}

function nextChangeMapOf(chainByTx: ReadonlyMap<string, readonly TransactionImportChange[]>): Map<string, TransactionImportChange> {
    const nextById: Map<string, TransactionImportChange> = new Map<string, TransactionImportChange>();
    for (const chain of chainByTx.values()) {
        linkNextChanges(chain, nextById);
    }
    return nextById;
}

function collectHandoverExternalIds(items: readonly OwnedHandover[]): string[] {
    const ids: string[] = [];
    for (const item of items) {
        const nextOwner: TransactionImportChange | undefined = item.followers[0];
        if (nextOwner !== undefined && nextOwner.afterState.externalId !== item.row.externalId) {
            ids.push(nextOwner.afterState.externalId);
        }
    }
    return ids;
}

function collectRestoreExternalIds(changes: readonly TransactionImportChange[]): string[] {
    const ids: string[] = [];
    for (const change of changes) {
        if (change.beforeState.externalId !== change.afterState.externalId) {
            ids.push(change.beforeState.externalId);
        }
    }
    return ids;
}

function externalIdOwnerMap(rows: readonly Transaction[]): Map<string, string> {
    return new Map<string, string>(rows.map((row: Transaction): [string, string] => [row.externalId, row.id]));
}

function isExternalIdTaken(owners: ReadonlyMap<string, string>, externalId: string, rowId: string): boolean {
    const ownerId: string | undefined = owners.get(externalId);
    return ownerId !== undefined && ownerId !== rowId;
}

function updateTakenOwners(takenOwners: Map<string, string>, row: Transaction, patch: TransactionPatch): void {
    if (typeof patch.externalId !== 'string' || patch.externalId === row.externalId) {
        return;
    }
    takenOwners.delete(row.externalId);
    takenOwners.set(patch.externalId, row.id);
}

@Injectable()
export class TransactionImportService {
    public constructor(
        private readonly imports: TransactionImportDomain,
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly categories: CategoryReaderService,
        private readonly changed: TransactionsChangedService
    ) {}

    public async record(input: RecordImportInput): Promise<ImportView> {
        await this.accounts.require(input.accountId);
        return toImportView(await this.imports.record(input));
    }

    public async finish(id: string, counts: FinishImportInput): Promise<ImportView> {
        return toImportView(await this.imports.finish(id, counts));
    }

    public async undo(id: string): Promise<UndoImportResult> {
        const result: UndoImportResult = await this.performUndo(id);
        if (result.removed > 0 || result.restored > 0) {
            await this.changed.notify();
        }
        return result;
    }

    public async find(id: string): Promise<ImportView> {
        return toImportView(await this.imports.require(id));
    }

    public async findCompletedByHash(fileSha256: string): Promise<ImportView | null> {
        const found: TransactionImport | null = await this.imports.findCompletedByHash(fileSha256);
        return found === null ? null : toImportView(found);
    }

    public async list(page: number, pageSize: number = IMPORT_LIST_PAGE_SIZE): Promise<Page<ImportView>> {
        const result: Page<TransactionImport> = await this.imports.page(page, pageSize);
        return { data: result.data.map((row: TransactionImport): ImportView => toImportView(row)), pagination: result.pagination };
    }

    public async countCompleted(): Promise<number> {
        return this.imports.countCompleted();
    }

    public async countUncategorizedOutgoing(importId: string): Promise<number> {
        return this.transactions.countUncategorizedOutgoingOfImport(importId);
    }

    @UsingTransaction()
    private async performUndo(id: string): Promise<UndoImportResult> {
        await this.accounts.lockCompany();
        const current: TransactionImport = await this.imports.require(id);
        if (isInactiveImport(current.status)) {
            return EMPTY_UNDO;
        }
        const account: FinancialAccount | null = await this.accounts.lockIfActive(current.accountId);
        const owned: UndoImportResult = await this.undoOwned(id, current.accountId);
        const changed: UndoImportResult = await this.undoChanges(id, current.accountId);
        await this.imports.removeChangesByImport(id);
        await this.transactions.releaseAbsorbedByImport(id);
        await this.imports.markUndone(id);
        await this.cleanupAccount(current, account);
        return {
            removed: owned.removed,
            restored: owned.restored + changed.restored,
            skipped: [...owned.skipped, ...changed.skipped]
        };
    }

    private async undoOwned(importId: string, accountId: string): Promise<UndoImportResult> {
        const ownedRows: Transaction[] = await this.transactions.listByImport(importId);
        if (ownedRows.length === 0) {
            return EMPTY_UNDO;
        }
        const allChanges: TransactionImportChange[] = await this.imports.listChangesByTransactionIds(
            ownedRows.map((row: Transaction): string => row.id)
        );
        const split: OwnedSplit = splitOwnedRows(ownedRows, groupChangesByTransaction(allChanges, importId));
        const removed: number = await this.transactions.removeByIds(split.toDeleteIds);
        const handedOver: { readonly restored: number; readonly skipped: readonly string[] } = await this.applyHandovers(
            accountId,
            split.toHandOver
        );
        return { removed, restored: handedOver.restored, skipped: handedOver.skipped };
    }

    private async applyHandovers(
        accountId: string,
        items: readonly OwnedHandover[]
    ): Promise<{ readonly restored: number; readonly skipped: readonly string[] }> {
        if (items.length === 0) {
            return { restored: 0, skipped: [] };
        }
        const takenOwners: Map<string, string> = await this.loadExternalIdOwners(accountId, collectHandoverExternalIds(items));
        let restored: number = 0;
        const skipped: string[] = [];
        for (const item of items) {
            const outcome: ChangeOutcome = await this.handOverOne(item, takenOwners);
            restored += outcome.restored;
            if (outcome.skippedId !== null) {
                skipped.push(outcome.skippedId);
            }
        }
        return { restored, skipped };
    }

    private async handOverOne(item: OwnedHandover, takenOwners: Map<string, string>): Promise<ChangeOutcome> {
        const nextOwner: TransactionImportChange | undefined = item.followers[0];
        if (nextOwner === undefined) {
            return { restored: 0, skippedId: null };
        }
        const later: readonly TransactionImportChange[] = item.followers.slice(1);
        const hasLaterUpdate: boolean = later.some((entry: TransactionImportChange): boolean => entry.kind === IMPORT_CHANGE_KINDS.updated);
        const externalIdTaken: boolean = isExternalIdTaken(takenOwners, nextOwner.afterState.externalId, item.row.id);
        const plan: HandoverPlan = planHandover(item.row, nextOwner, hasLaterUpdate, externalIdTaken);
        await this.transactions.patch(item.row.id, plan.patch);
        updateTakenOwners(takenOwners, item.row, plan.patch);
        await this.imports.removeChangesByIds([nextOwner.id]);
        await this.repointFollowers(nextOwner, later);
        return { restored: plan.changedContent ? 1 : 0, skippedId: plan.skipped ? item.row.id : null };
    }

    private async repointFollowers(nextOwner: TransactionImportChange, later: readonly TransactionImportChange[]): Promise<void> {
        if (nextOwner.kind !== IMPORT_CHANGE_KINDS.matched || snapshotsEqual(nextOwner.beforeState, nextOwner.afterState)) {
            return;
        }
        for (const target of followersToRepoint(later)) {
            await this.imports.updateChangeBeforeState(target.id, nextOwner.afterState);
        }
    }

    private async undoChanges(importId: string, accountId: string): Promise<UndoImportResult> {
        const ownChanges: TransactionImportChange[] = await this.imports.listChangesByImport(importId);
        const updatedChanges: TransactionImportChange[] = ownChanges.filter(
            (change: TransactionImportChange): boolean => change.kind === IMPORT_CHANGE_KINDS.updated
        );
        if (updatedChanges.length === 0) {
            return EMPTY_UNDO;
        }
        const context: ChangeUndoContext = await this.loadChangeUndoContext(accountId, updatedChanges);
        let restored: number = 0;
        const skipped: string[] = [];
        for (const change of updatedChanges) {
            const outcome: ChangeOutcome = await this.undoUpdatedChange(change, context);
            restored += outcome.restored;
            if (outcome.skippedId !== null) {
                skipped.push(outcome.skippedId);
            }
        }
        return { removed: 0, restored, skipped };
    }

    private async loadChangeUndoContext(
        accountId: string,
        updatedChanges: readonly TransactionImportChange[]
    ): Promise<ChangeUndoContext> {
        const txIds: string[] = updatedChanges.map((change: TransactionImportChange): string => change.transactionId);
        const rows: Transaction[] = await this.transactions.listByIds(txIds);
        const allChanges: TransactionImportChange[] = await this.imports.listChangesByTransactionIds(txIds);
        const chainByTx: Map<string, TransactionImportChange[]> = groupChangesByTransaction(allChanges, null);
        const activeCategories: ReadonlySet<string> = await this.loadActiveCategories(updatedChanges);
        const takenOwners: Map<string, string> = await this.loadExternalIdOwners(accountId, collectRestoreExternalIds(updatedChanges));
        return {
            txById: new Map<string, Transaction>(rows.map((row: Transaction): [string, Transaction] => [row.id, row])),
            nextByChangeId: nextChangeMapOf(chainByTx),
            activeCategories,
            takenOwners
        };
    }

    private async undoUpdatedChange(change: TransactionImportChange, context: ChangeUndoContext): Promise<ChangeOutcome> {
        const row: Transaction | undefined = context.txById.get(change.transactionId);
        if (row === undefined) {
            return { restored: 0, skippedId: null };
        }
        const nextChange: TransactionImportChange | undefined = context.nextByChangeId.get(change.id);
        if (nextChange !== undefined) {
            await this.spliceFollower(change, nextChange);
            return { restored: 0, skippedId: row.id };
        }
        return this.restoreLatestChange(row, change, context);
    }

    private async spliceFollower(change: TransactionImportChange, nextChange: TransactionImportChange): Promise<void> {
        if (nextChange.kind === IMPORT_CHANGE_KINDS.matched) {
            await this.imports.promoteChangeToUpdated(nextChange.id, change.beforeState, change.afterState, change.categoryUpdated);
            return;
        }
        await this.imports.updateChangeBeforeState(
            nextChange.id,
            change.beforeState,
            nextChange.categoryUpdated || change.categoryUpdated
        );
    }

    private async restoreLatestChange(
        row: Transaction,
        change: TransactionImportChange,
        context: ChangeUndoContext
    ): Promise<ChangeOutcome> {
        const externalIdTaken: boolean = isExternalIdTaken(context.takenOwners, change.beforeState.externalId, row.id);
        const plan: RestorePlan = planRestore(row, change, context.activeCategories, externalIdTaken);
        if (plan.kind === 'skip') {
            return { restored: 0, skippedId: row.id };
        }
        if (plan.kind === 'noop') {
            return { restored: 0, skippedId: null };
        }
        await this.transactions.patch(row.id, plan.patch);
        updateTakenOwners(context.takenOwners, row, plan.patch);
        return { restored: 1, skippedId: null };
    }

    private async loadActiveCategories(updatedChanges: readonly TransactionImportChange[]): Promise<ReadonlySet<string>> {
        const needsCheck: boolean = updatedChanges.some(
            (change: TransactionImportChange): boolean => change.categoryUpdated && change.beforeState.categoryId !== null
        );
        if (!needsCheck) {
            return new Set<string>();
        }
        const categories: readonly SpendingCategory[] = await this.categories.listForCompany();
        return new Set<string>(categories.map((category: SpendingCategory): string => category.id));
    }

    private async loadExternalIdOwners(accountId: string, candidateIds: readonly string[]): Promise<Map<string, string>> {
        const unique: string[] = [...new Set<string>(candidateIds)];
        if (unique.length === 0) {
            return new Map<string, string>();
        }
        const existing: Transaction[] = [];
        for (const chunk of chunkOf(unique, INGESTION_CHUNK_SIZE)) {
            existing.push(...(await this.transactions.findByExternalIds(accountId, chunk)));
        }
        return externalIdOwnerMap(existing);
    }

    private async cleanupAccount(current: TransactionImport, account: FinancialAccount | null): Promise<void> {
        if (account === null || account.provider !== null) {
            return;
        }
        if (current.createdAccount && (await this.cleanupCreatedAccount(current))) {
            return;
        }
        if (current.filledNumberLast4 !== null) {
            await this.cleanupFilledLast4(current, current.filledNumberLast4);
        }
    }

    private async cleanupCreatedAccount(current: TransactionImport): Promise<boolean> {
        const nextImport: TransactionImport | null = await this.imports.findEarliestActiveByAccountExcluding(current.accountId, [
            current.id
        ]);
        if (nextImport !== null) {
            await this.imports.markCreatedAccount(nextImport.id);
            return false;
        }
        if (await this.transactions.hasAnyByAccountExcludingImport(current.accountId, current.id)) {
            return false;
        }
        await this.accounts.removeMany([current.accountId]);
        return true;
    }

    private async cleanupFilledLast4(current: TransactionImport, numberLast4: string): Promise<void> {
        const laterImport: TransactionImport | null = await this.imports.findEarliestActiveByAccountAfter(
            current.accountId,
            current.createdAt,
            current.id
        );
        if (laterImport !== null) {
            await this.imports.setFilledNumberLast4IfEmpty(laterImport.id, numberLast4);
            return;
        }
        await this.accounts.clearNumberLast4If(current.accountId, numberLast4);
    }
}

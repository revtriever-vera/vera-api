import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { CategoryRule, CategoryRuleService } from '../../spending-categories/services/category-rule.service';
import { chunkOf } from '../domain/collections';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import {
    HandoverGroups,
    HandoverPlan,
    OwnedHandover,
    OwnedSplit,
    RestorePlan,
    SplicePlan,
    assertReplacementFile,
    assertReplacementRows,
    collectHandoverExternalIds,
    collectRestoreExternalIds,
    countHandoversByImport,
    externalIdOwnerMap,
    followersMapOf,
    followersToRepoint,
    groupChangesByTransaction,
    hasLaterUpdate,
    isExternalIdTaken,
    isInactiveImport,
    planHandover,
    planRestore,
    planSplice,
    repointedBeforeState,
    splitHandovers,
    splitOwnedRows,
    updateTakenOwners
} from '../domain/import-undo';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { ImportReplaceConflictError } from '../domain/transactions.errors';
import {
    FinancialAccount,
    IMPORT_CHANGE_KINDS,
    INGESTION_CHUNK_SIZE,
    IncomingTransaction,
    Transaction,
    TransactionImport,
    TransactionImportChange,
    TransactionPatch,
    TransactionSnapshot,
    UndoImportResult
} from '../domain/transactions.types';
import { TransactionsChangedService } from './transactions-changed.service';

const EMPTY_UNDO: UndoImportResult = { removed: 0, restored: 0, skipped: [] };

export interface ReplacementFile {
    readonly fileSha256: string;
    readonly itemsFor: (account: FinancialAccount) => readonly IncomingTransaction[];
}

interface ChangeOutcome {
    readonly restored: number;
    readonly skippedId: string | null;
}

interface HandoverBatch {
    readonly restored: number;
    readonly skipped: readonly string[];
    readonly keptAsIdentityIds: ReadonlySet<string>;
}

interface ChangeUndoContext {
    readonly txById: ReadonlyMap<string, Transaction>;
    readonly followersByChangeId: ReadonlyMap<string, readonly TransactionImportChange[]>;
    readonly activeCategories: ReadonlySet<string>;
    readonly activeRules: ReadonlyMap<string, string>;
    readonly takenOwners: Map<string, string>;
}

@Injectable()
export class TransactionImportUndoService {
    public constructor(
        private readonly imports: TransactionImportDomain,
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly categories: CategoryReaderService,
        private readonly rules: CategoryRuleService,
        private readonly changed: TransactionsChangedService
    ) {}

    public async undo(id: string): Promise<UndoImportResult> {
        const result: UndoImportResult = await this.performUndo(id, null);
        if (result.removed > 0 || result.restored > 0) {
            await this.changed.notify();
        }
        return result;
    }

    public async undoForReplacement(id: string, file: ReplacementFile): Promise<UndoImportResult> {
        return this.performUndo(id, file);
    }

    @UsingTransaction()
    private async performUndo(id: string, file: ReplacementFile | null): Promise<UndoImportResult> {
        await this.accounts.lockCompany();
        const current: TransactionImport = await this.imports.require(id);
        if (file !== null) {
            assertReplacementFile(current, file.fileSha256);
        }
        if (isInactiveImport(current.status)) {
            return EMPTY_UNDO;
        }
        const account: FinancialAccount | null = await this.accounts.lockIfActive(current.accountId);
        const owned: UndoImportResult = await this.undoOwned(current, account, file);
        const changed: UndoImportResult = await this.undoChanges(id, current.accountId);
        if (file !== null && (owned.removed !== current.rows || changed.restored > 0 || changed.skipped.length > 0)) {
            throw new ImportReplaceConflictError();
        }
        await this.imports.removeChangesByImport(id);
        await this.transactions.releaseAbsorbedByImport(id);
        await this.imports.markUndone(id);
        await this.cleanupAccount(current, account);
        return { removed: owned.removed, restored: owned.restored + changed.restored, skipped: [...owned.skipped, ...changed.skipped] };
    }

    private async undoOwned(
        current: TransactionImport,
        account: FinancialAccount | null,
        file: ReplacementFile | null
    ): Promise<UndoImportResult> {
        const ownedRows: Transaction[] = await this.transactions.lockByImport(current.id);
        if (file !== null) {
            assertReplacementRows(ownedRows, account === null ? [] : file.itemsFor(account), current.rows);
        }
        if (ownedRows.length === 0) {
            return EMPTY_UNDO;
        }
        const allChanges: TransactionImportChange[] = await this.imports.listChangesByTransactionIds(
            ownedRows.map((row: Transaction): string => row.id)
        );
        const split: OwnedSplit = splitOwnedRows(ownedRows, groupChangesByTransaction(allChanges, current.id));
        if (file !== null && split.toHandOver.length > 0) {
            throw new ImportReplaceConflictError();
        }
        const removed: number = await this.transactions.removeByIds(split.toDeleteIds);
        const handedOver: HandoverBatch = await this.applyHandovers(current.accountId, split.toHandOver);
        return { removed, restored: handedOver.restored, skipped: handedOver.skipped };
    }

    private async applyHandovers(accountId: string, items: readonly OwnedHandover[]): Promise<HandoverBatch> {
        if (items.length === 0) {
            return { restored: 0, skipped: [], keptAsIdentityIds: new Set<string>() };
        }
        const groups: HandoverGroups = splitHandovers(items);
        await this.reassignBulk(groups.bulkByImport);
        const batch: HandoverBatch = await this.applyIndividualHandovers(accountId, groups.individual);
        const toRemoveIds: string[] = items
            .map((item: OwnedHandover): string => item.nextOwner.id)
            .filter((changeId: string): boolean => !batch.keptAsIdentityIds.has(changeId));
        await this.imports.removeChangesByIds(toRemoveIds);
        await this.creditReceivers(items);
        return batch;
    }

    private async reassignBulk(bulkByImport: ReadonlyMap<string, readonly string[]>): Promise<void> {
        for (const [importId, transactionIds] of bulkByImport) {
            await this.transactions.reassignImport(transactionIds, importId);
        }
    }

    private async creditReceivers(items: readonly OwnedHandover[]): Promise<void> {
        for (const [importId, count] of countHandoversByImport(items)) {
            await this.imports.receiveHandedOverRows(importId, count);
        }
    }

    private async applyIndividualHandovers(accountId: string, items: readonly OwnedHandover[]): Promise<HandoverBatch> {
        const keptAsIdentityIds: Set<string> = new Set<string>();
        if (items.length === 0) {
            return { restored: 0, skipped: [], keptAsIdentityIds };
        }
        const takenOwners: Map<string, string> = await this.loadExternalIdOwners(accountId, collectHandoverExternalIds(items));
        let restored: number = 0;
        const skipped: string[] = [];
        for (const item of items) {
            const outcome: ChangeOutcome = await this.handOverOne(item, takenOwners, keptAsIdentityIds);
            restored += outcome.restored;
            if (outcome.skippedId !== null) {
                skipped.push(outcome.skippedId);
            }
        }
        return { restored, skipped, keptAsIdentityIds };
    }

    private async handOverOne(
        item: OwnedHandover,
        takenOwners: Map<string, string>,
        keptAsIdentityIds: Set<string>
    ): Promise<ChangeOutcome> {
        const externalIdTaken: boolean = isExternalIdTaken(takenOwners, item.nextOwner.afterState.externalId, item.row.id);
        const plan: HandoverPlan = planHandover(item.row, item.nextOwner, hasLaterUpdate(item.later), externalIdTaken);
        await this.transactions.patch(item.row.id, plan.patch);
        updateTakenOwners(takenOwners, item.row, plan.patch);
        await this.finalizeHandover(item, plan, keptAsIdentityIds);
        return { restored: plan.changedContent ? 1 : 0, skippedId: plan.skipped ? item.row.id : null };
    }

    private async finalizeHandover(item: OwnedHandover, plan: HandoverPlan, keptAsIdentityIds: Set<string>): Promise<void> {
        if (item.nextOwner.kind === IMPORT_CHANGE_KINDS.matched && !plan.skipped) {
            await this.repointFollowers(item.nextOwner.beforeState, item.nextOwner.afterState, item.later);
        }
        const finalExternalId: string = plan.patch.externalId ?? item.row.externalId;
        if (finalExternalId !== item.nextOwner.afterState.externalId) {
            await this.imports.markChangeAsIdentity(item.nextOwner.id);
            keptAsIdentityIds.add(item.nextOwner.id);
        }
    }

    private async repointFollowers(
        previousState: TransactionSnapshot,
        newState: TransactionSnapshot,
        later: readonly TransactionImportChange[]
    ): Promise<void> {
        for (const target of followersToRepoint(later, previousState)) {
            await this.imports.updateChangeBeforeState(target.id, repointedBeforeState(target.beforeState, newState));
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
        const context: ChangeUndoContext = await this.loadUndoContext(accountId, updatedChanges);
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

    private async loadUndoContext(accountId: string, updatedChanges: readonly TransactionImportChange[]): Promise<ChangeUndoContext> {
        const txIds: string[] = updatedChanges.map((change: TransactionImportChange): string => change.transactionId);
        const rows: Transaction[] = await this.transactions.lockByIds(txIds);
        const allChanges: TransactionImportChange[] = await this.imports.listChangesByTransactionIds(txIds);
        const followersByChangeId: Map<string, TransactionImportChange[]> = followersMapOf(groupChangesByTransaction(allChanges, null));
        const activeCategories: ReadonlySet<string> = await this.loadActiveCategories(updatedChanges);
        const activeRules: ReadonlyMap<string, string> = await this.loadActiveRules(updatedChanges);
        const takenOwners: Map<string, string> = await this.loadExternalIdOwners(
            accountId,
            collectRestoreExternalIds(updatedChanges, followersByChangeId)
        );
        return {
            txById: new Map<string, Transaction>(rows.map((row: Transaction): [string, Transaction] => [row.id, row])),
            followersByChangeId,
            activeCategories,
            activeRules,
            takenOwners
        };
    }

    private async undoUpdatedChange(change: TransactionImportChange, context: ChangeUndoContext): Promise<ChangeOutcome> {
        const row: Transaction | undefined = context.txById.get(change.transactionId);
        if (row === undefined) {
            return { restored: 0, skippedId: null };
        }
        const [nextChange, ...later]: readonly TransactionImportChange[] = context.followersByChangeId.get(change.id) ?? [];
        if (nextChange !== undefined) {
            return this.spliceFollower(row, change, nextChange, later, context);
        }
        return this.restoreLatestChange(row, change, context);
    }

    private async spliceFollower(
        row: Transaction,
        change: TransactionImportChange,
        nextChange: TransactionImportChange,
        later: readonly TransactionImportChange[],
        context: ChangeUndoContext
    ): Promise<ChangeOutcome> {
        const externalIdTaken: boolean = isExternalIdTaken(context.takenOwners, nextChange.afterState.externalId, row.id);
        const plan: SplicePlan = planSplice(row, change, nextChange, hasLaterUpdate(later), externalIdTaken);
        if (plan.kind === 'keep') {
            return { restored: 0, skippedId: row.id };
        }
        if (plan.kind === 'repoint') {
            await this.imports.updateChangeBeforeState(nextChange.id, plan.beforeState, plan.categoryUpdated);
            return { restored: 0, skippedId: row.id };
        }
        return this.applyPromotion(row, change, nextChange, later, plan, context.takenOwners);
    }

    private async applyPromotion(
        row: Transaction,
        change: TransactionImportChange,
        nextChange: TransactionImportChange,
        later: readonly TransactionImportChange[],
        plan: Extract<SplicePlan, { readonly kind: 'promote' }>,
        takenOwners: Map<string, string>
    ): Promise<ChangeOutcome> {
        await this.imports.promoteChangeToUpdated(nextChange.id, plan.beforeState, plan.categoryUpdated);
        if (plan.rowPatch !== null) {
            await this.preserveOwnerIdentity(row, plan.beforeState, plan.rowPatch);
            await this.transactions.patch(row.id, plan.rowPatch);
            updateTakenOwners(takenOwners, row, plan.rowPatch);
        }
        if (plan.repointFollowers) {
            await this.repointFollowers(change.afterState, nextChange.afterState, later);
        }
        return { restored: plan.changedContent ? 1 : 0, skippedId: plan.changedContent ? null : row.id };
    }

    private async preserveOwnerIdentity(row: Transaction, ownerState: TransactionSnapshot, patch: TransactionPatch): Promise<void> {
        if (row.importId === null || patch.externalId === undefined || patch.externalId === ownerState.externalId) {
            return;
        }
        await this.imports.recordChanges([
            {
                importId: row.importId,
                transactionId: row.id,
                kind: IMPORT_CHANGE_KINDS.identity,
                beforeState: ownerState,
                afterState: ownerState,
                categoryUpdated: false
            }
        ]);
    }

    private async restoreLatestChange(
        row: Transaction,
        change: TransactionImportChange,
        context: ChangeUndoContext
    ): Promise<ChangeOutcome> {
        const externalIdTaken: boolean = isExternalIdTaken(context.takenOwners, change.beforeState.externalId, row.id);
        const plan: RestorePlan = planRestore(row, change, context.activeCategories, context.activeRules, externalIdTaken);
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

    private async loadActiveRules(updatedChanges: readonly TransactionImportChange[]): Promise<ReadonlyMap<string, string>> {
        const needsCheck: boolean = updatedChanges.some(
            (change: TransactionImportChange): boolean => change.categoryUpdated && change.beforeState.ruleId !== null
        );
        if (!needsCheck) {
            return new Map<string, string>();
        }
        const rules: readonly CategoryRule[] = await this.rules.listForCompany();
        return new Map<string, string>(rules.map((rule: CategoryRule): [string, string] => [rule.id, rule.categoryId]));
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
        if (account?.provider !== null) {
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
        const nextImport: TransactionImport | null = await this.imports.findEarliestActiveExcluding(current.accountId, [current.id]);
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
        const laterImport: TransactionImport | null = await this.imports.findEarliestActiveAfter(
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

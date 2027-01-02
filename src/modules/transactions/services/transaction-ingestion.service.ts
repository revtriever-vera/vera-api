import { Injectable } from '@nestjs/common';
import { TransactionalContext, UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CandidatePool } from '../domain/cross-source-matcher';
import { chunkOf } from '../domain/collections';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { isVisibleImportUpdate, matchedSnapshotOf, snapshotOfRow, updatedSnapshotOf } from '../domain/import-undo';
import {
    Decision,
    LinkedRow,
    PlannedItem,
    PlanContext,
    RowCandidate,
    isBankConnectionSource,
    isFileSource,
    plan,
    rangeOf,
    toCandidate
} from '../domain/ingestion-planner';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { ImportReplaceConflictError } from '../domain/transactions.errors';
import { toDateString } from '../domain/transaction.mapper';
import {
    CATEGORY_ORIGINS,
    CategorizationOutcome,
    DateRange,
    FinancialAccount,
    IMPORT_CHANGE_KINDS,
    INGESTION_CHUNK_SIZE,
    IngestionBatch,
    INGESTION_CHANNELS,
    IngestionChannel,
    IncomingTransaction,
    IngestionResult,
    NewTransaction,
    PreparedTransaction,
    RecordImportChangeInput,
    SimilarMatch,
    TRANSACTION_SOURCES,
    Transaction,
    TransactionImportChange,
    TransactionPatch,
    TransactionSource,
    UndoImportResult
} from '../domain/transactions.types';
import { TransactionCategorizerService } from '../../spending-categories/services/transaction-categorizer.service';
import { PreparedBatch, TransactionPreparerService } from './transaction-preparer.service';
import { TransactionsChangedService } from './transactions-changed.service';
import { TransactionsLogService } from './transactions-log.service';
import { TransactionsMetricsService } from './transactions-metrics.service';

export type { IngestionBatch, IngestionResult, SimilarMatch };

interface CategoryFields {
    readonly categoryId: string | null;
    readonly categorySource: string;
    readonly ruleId: string | null;
}

type Counter = Exclude<keyof IngestionResult, 'similar' | 'visibleImportUpdates'>;

type NewBySource = ReadonlyMap<string, number>;

interface ChunkOutcome {
    readonly result: IngestionResult;
    readonly newBySource: NewBySource;
}

type ContentColumn =
    | 'date'
    | 'amountMinor'
    | 'description'
    | 'normalizedDescription'
    | 'counterpartyName'
    | 'counterpartyKey'
    | 'providerCategoryId'
    | 'installmentNumber'
    | 'installmentTotal';

const EMPTY_RESULT: IngestionResult = {
    inserted: 0,
    updated: 0,
    visibleImportUpdates: 0,
    unchanged: 0,
    duplicates: 0,
    superseded: 0,
    rejected: 0,
    similar: []
};
const UNCATEGORIZED: CategorizationOutcome = { categoryId: null, source: CATEGORY_ORIGINS.none, ruleId: null };

function bump(result: IngestionResult, counter: Counter, amount: number = 1): IngestionResult {
    return { ...result, [counter]: result[counter] + amount };
}

function channelOf(batch: IngestionBatch): IngestionChannel | null {
    if (isBankConnectionSource(batch.source)) {
        return INGESTION_CHANNELS.bankConnection;
    }
    if (batch.source === TRANSACTION_SOURCES.sample || batch.isSample === true) {
        return null;
    }
    return batch.channel ?? INGESTION_CHANNELS.upload;
}

function addCounts(target: Map<string, number>, counts: NewBySource): void {
    for (const [source, amount] of counts) {
        target.set(source, (target.get(source) ?? 0) + amount);
    }
}

function copyPeriods(target: Map<string, DateRange>, source: ReadonlyMap<string, DateRange>): void {
    for (const [id, range] of source) {
        target.set(id, range);
    }
}

function importIdOf(row: Transaction): string | null {
    return row.importId ?? row.absorbedImportId;
}

function periodOfRow(row: Transaction, periods: ReadonlyMap<string, DateRange>): DateRange | null {
    const importId: string | null = importIdOf(row);
    return importId === null ? null : (periods.get(importId) ?? null);
}

function uniqueImportIds(rows: readonly Transaction[]): string[] {
    const ids: Set<string> = new Set<string>();
    for (const row of rows) {
        const importId: string | null = importIdOf(row);
        if (importId !== null) {
            ids.add(importId);
        }
    }
    return [...ids];
}

function merge(left: IngestionResult, right: IngestionResult): IngestionResult {
    return {
        inserted: left.inserted + right.inserted,
        updated: left.updated + right.updated,
        visibleImportUpdates: left.visibleImportUpdates + right.visibleImportUpdates,
        unchanged: left.unchanged + right.unchanged,
        duplicates: left.duplicates + right.duplicates,
        superseded: left.superseded + right.superseded,
        rejected: left.rejected + right.rejected,
        similar: [...left.similar, ...right.similar]
    };
}

function recordSimilar(decision: Extract<Decision, { kind: 'insert' }>, item: PreparedTransaction, similar: SimilarMatch[]): void {
    if (decision.similarTo !== null) {
        similar.push(toSimilarMatch(decision.id, item, decision.similarTo));
    }
}

function accountRowMap(rows: readonly Transaction[], accountId: string): Map<string, Transaction> {
    return new Map<string, Transaction>(
        rows
            .filter((row: Transaction): boolean => row.accountId === accountId)
            .map((row: Transaction): [string, Transaction] => [row.id, row])
    );
}

function linkedByExternalIdMap(
    links: readonly TransactionImportChange[],
    byId: ReadonlyMap<string, Transaction>
): Map<string, LinkedRow[]> {
    const map: Map<string, LinkedRow[]> = new Map<string, LinkedRow[]>();
    const seen: Set<string> = new Set<string>();
    for (const link of links) {
        const row: Transaction | undefined = byId.get(link.transactionId);
        const externalId: string = link.afterState.externalId;
        const key: string = `${externalId}\0${link.transactionId}`;
        if (row === undefined || seen.has(key)) {
            continue;
        }
        seen.add(key);
        const list: LinkedRow[] = map.get(externalId) ?? [];
        list.push({ row, snapshot: link.afterState });
        map.set(externalId, list);
    }
    return map;
}

function absorbingByExternalId(rows: readonly Transaction[]): Map<string, Transaction> {
    const map: Map<string, Transaction> = new Map<string, Transaction>();
    for (const row of rows) {
        if (row.absorbedExternalId !== null) {
            map.set(row.absorbedExternalId, row);
        }
    }
    return map;
}

function toSimilarMatch(transactionId: string, item: PreparedTransaction, existing: Transaction): SimilarMatch {
    return {
        transactionId,
        existingTransactionId: existing.id,
        date: item.date,
        amountMinor: item.amountMinor,
        description: item.description,
        existingDate: toDateString(existing.date),
        existingDescription: existing.description
    };
}

interface CategoryProbe {
    readonly amountMinor: number;
    readonly normalizedDescription: string;
    readonly counterpartyKey: string | null;
    readonly providerCategoryId: string | null;
}

function categorizationInputOf(item: PreparedTransaction): CategoryProbe {
    return {
        amountMinor: item.amountMinor,
        normalizedDescription: item.normalizedDescription,
        counterpartyKey: item.counterpartyKey,
        providerCategoryId: item.providerCategoryId
    };
}

function newBySourceOf(rows: readonly NewTransaction[], inserted: ReadonlySet<string>): NewBySource {
    const counts: Map<string, number> = new Map<string, number>();
    for (const row of rows) {
        if (inserted.has(row.externalId) && row.absorbedExternalId === null) {
            const source: string = row.categorySource;
            counts.set(source, (counts.get(source) ?? 0) + 1);
        }
    }
    return counts;
}

@Injectable()
export class TransactionIngestionService {
    public constructor(
        private readonly accounts: FinancialAccountDomain,
        private readonly transactions: TransactionDomain,
        private readonly imports: TransactionImportDomain,
        private readonly categorizer: TransactionCategorizerService,
        private readonly preparer: TransactionPreparerService,
        private readonly logs: TransactionsLogService,
        private readonly metrics: TransactionsMetricsService,
        private readonly changed: TransactionsChangedService
    ) {}

    public async ingest(batch: IngestionBatch, replacement: UndoImportResult | null = null): Promise<IngestionResult> {
        const startedAt: number = Date.now();
        const account: FinancialAccount = await this.accounts.require(batch.accountId);
        const prepared: PreparedBatch = this.preparer.prepareBatch(batch.items);
        if (replacement !== null && (prepared.items.length !== replacement.removed || prepared.rejected > 0)) {
            throw new ImportReplaceConflictError();
        }
        let total: IngestionResult = { ...EMPTY_RESULT, rejected: prepared.rejected, duplicates: prepared.duplicates };
        const newBySource: Map<string, number> = new Map<string, number>();
        if (prepared.items.length > 0) {
            const outcome: ChunkOutcome = await this.persistBatch(batch, account, prepared.items);
            total = merge(total, outcome.result);
            addCounts(newBySource, outcome.newBySource);
        }
        if (replacement !== null) {
            await TransactionalContext.get().afterCommit(() => this.finishIngest(batch, account.id, total, newBySource, startedAt, true));
            return total;
        }
        await this.finishIngest(batch, account.id, total, newBySource, startedAt, false);
        return total;
    }

    public async countUncategorizedOutgoing(items: readonly IncomingTransaction[]): Promise<number> {
        const outgoing: PreparedTransaction[] = this.preparer.prepareOutgoing(items);
        const results: readonly CategorizationOutcome[] = await this.categorizer.previewMany(
            outgoing.map((item: PreparedTransaction): CategoryProbe => categorizationInputOf(item))
        );
        return results.filter((result: CategorizationOutcome): boolean => result.categoryId === null).length;
    }

    private async finishIngest(
        batch: IngestionBatch,
        accountId: string,
        total: IngestionResult,
        newBySource: NewBySource,
        startedAt: number,
        removedOriginal: boolean
    ): Promise<void> {
        this.metrics.ingested(batch.source, total);
        this.countNew(batch, newBySource);
        this.logs.ingested(batch.source, accountId, total, Date.now() - startedAt);
        if (removedOriginal || total.inserted + total.updated + total.superseded > 0) {
            await this.changed.notify();
        }
    }

    private countNew(batch: IngestionBatch, newBySource: NewBySource): void {
        const channel: IngestionChannel | null = channelOf(batch);
        if (channel !== null) {
            this.metrics.newTransactions(channel, newBySource);
        }
    }

    @UsingTransaction()
    private async persistBatch(
        batch: IngestionBatch,
        account: FinancialAccount,
        items: readonly PreparedTransaction[]
    ): Promise<ChunkOutcome> {
        await this.accounts.lock(account.id);
        if (batch.importId !== undefined && batch.importId !== null) {
            await this.imports.requireOpen(batch.importId);
        }
        const context: PlanContext = await this.loadContext(batch.source, account.id, items);
        const planned: PlannedItem[] = plan(items, context);
        let result: IngestionResult = EMPTY_RESULT;
        const newBySource: Map<string, number> = new Map<string, number>();
        for (const chunk of chunkOf(planned, INGESTION_CHUNK_SIZE)) {
            const outcomes: Map<string, CategorizationOutcome> = await this.categorize(chunk);
            const outcome: ChunkOutcome = await this.write(batch, account, chunk, outcomes);
            result = merge(result, outcome.result);
            addCounts(newBySource, outcome.newBySource);
        }
        return { result, newBySource };
    }

    private async loadContext(source: TransactionSource, accountId: string, items: readonly PreparedTransaction[]): Promise<PlanContext> {
        const externalIds: string[] = items.map((item: PreparedTransaction): string => item.externalId);
        const existing: Transaction[] = await this.loadByExternalIds(accountId, externalIds);
        const absorbedByExternalId: Map<string, Transaction> = await this.loadAbsorbedMap(source, accountId, externalIds);
        const linkedByExternalId: Map<string, LinkedRow[]> = await this.loadLinkedMap(source, accountId, externalIds);
        const candidates: RowCandidate[] = await this.loadCandidates(source, accountId, items);
        return {
            source,
            existing: new Map<string, Transaction>(existing.map((row: Transaction): [string, Transaction] => [row.externalId, row])),
            absorbedByExternalId,
            linkedByExternalId,
            pool: new CandidatePool<RowCandidate>(candidates),
            batchRange: rangeOf(items),
            newId: (): string => this.transactions.newId()
        };
    }

    private async loadByExternalIds(accountId: string, externalIds: readonly string[]): Promise<Transaction[]> {
        const rows: Transaction[] = [];
        for (const chunk of chunkOf(externalIds, INGESTION_CHUNK_SIZE)) {
            rows.push(...(await this.transactions.findByExternalIds(accountId, chunk)));
        }
        return rows;
    }

    private async loadAbsorbedMap(
        source: TransactionSource,
        accountId: string,
        externalIds: readonly string[]
    ): Promise<Map<string, Transaction>> {
        if (!isFileSource(source)) {
            return new Map<string, Transaction>();
        }
        const rows: Transaction[] = [];
        for (const chunk of chunkOf(externalIds, INGESTION_CHUNK_SIZE)) {
            rows.push(...(await this.transactions.findAbsorbing(accountId, chunk)));
        }
        return absorbingByExternalId(rows);
    }

    private async loadLinkedMap(
        source: TransactionSource,
        accountId: string,
        externalIds: readonly string[]
    ): Promise<Map<string, LinkedRow[]>> {
        if (!isFileSource(source)) {
            return new Map<string, LinkedRow[]>();
        }
        const links: TransactionImportChange[] = await this.imports.findChangeLinksByExternalIds(externalIds);
        if (links.length === 0) {
            return new Map<string, LinkedRow[]>();
        }
        const ids: string[] = [...new Set<string>(links.map((link: TransactionImportChange): string => link.transactionId))];
        return linkedByExternalIdMap(links, accountRowMap(await this.transactions.listByIds(ids), accountId));
    }

    private async loadCandidates(
        source: TransactionSource,
        accountId: string,
        items: readonly PreparedTransaction[]
    ): Promise<RowCandidate[]> {
        const rows: Transaction[] = await this.candidateRows(source, accountId, items);
        const periods: ReadonlyMap<string, DateRange> = isFileSource(source)
            ? await this.loadImportPeriods(rows)
            : new Map<string, DateRange>();
        return rows.map((row: Transaction): RowCandidate => toCandidate(row, periodOfRow(row, periods)));
    }

    private async loadImportPeriods(rows: readonly Transaction[]): Promise<ReadonlyMap<string, DateRange>> {
        const periods: Map<string, DateRange> = new Map<string, DateRange>();
        for (const chunk of chunkOf(uniqueImportIds(rows), INGESTION_CHUNK_SIZE)) {
            copyPeriods(periods, await this.imports.periodsByIds(chunk));
        }
        return periods;
    }

    private async candidateRows(
        source: TransactionSource,
        accountId: string,
        items: readonly PreparedTransaction[]
    ): Promise<Transaction[]> {
        const first: string | undefined = items[0]?.date;
        const last: string | undefined = items.at(-1)?.date;
        if (first === undefined || last === undefined) {
            return [];
        }
        if (isBankConnectionSource(source)) {
            return this.transactions.fileRows(accountId, first, last);
        }
        if (!isFileSource(source)) {
            return [];
        }
        const providers: Transaction[] = await this.transactions.providerRows(accountId, first, last);
        const files: Transaction[] = await this.transactions.fileRows(accountId, first, last);
        return [...providers, ...files];
    }

    private async categorize(planned: readonly PlannedItem[]): Promise<Map<string, CategorizationOutcome>> {
        const pending: PreparedTransaction[] = planned
            .filter((entry: PlannedItem): boolean => this.needsCategory(entry))
            .map((entry: PlannedItem): PreparedTransaction => entry.item);
        const results: readonly CategorizationOutcome[] = await this.categorizer.categorizeMany(
            pending.map((item: PreparedTransaction): CategoryProbe => categorizationInputOf(item))
        );
        return new Map<string, CategorizationOutcome>(
            pending.map((item: PreparedTransaction, index: number): [string, CategorizationOutcome] => [
                item.externalId,
                results[index] ?? UNCATEGORIZED
            ])
        );
    }

    private needsCategory(entry: PlannedItem): boolean {
        const decision: Decision = entry.decision;
        if (decision.kind === 'insert') {
            return entry.item.chosenCategoryId === null;
        }
        if (decision.kind === 'supersede') {
            return decision.file.categorySource !== CATEGORY_ORIGINS.user;
        }
        return decision.kind === 'update' && decision.recategorize;
    }

    private async write(
        batch: IngestionBatch,
        account: FinancialAccount,
        planned: readonly PlannedItem[],
        outcomes: ReadonlyMap<string, CategorizationOutcome>
    ): Promise<ChunkOutcome> {
        const rows: NewTransaction[] = planned.flatMap((entry: PlannedItem): NewTransaction[] =>
            this.newRow(batch, account, entry, outcomes)
        );
        await this.transactions.assertRoomFor(rows.length);
        const inserted: Set<string> = new Set<string>(await this.transactions.insertMany(rows));
        let result: IngestionResult = EMPTY_RESULT;
        const similar: SimilarMatch[] = [];
        const changes: RecordImportChangeInput[] = [];
        for (const entry of planned) {
            result = bump(result, await this.apply(batch, entry, inserted, outcomes, similar, changes));
        }
        await this.imports.recordChanges(changes);
        const visibleImportUpdates: number = changes.filter(isVisibleImportUpdate).length;
        return { result: { ...result, visibleImportUpdates, similar }, newBySource: newBySourceOf(rows, inserted) };
    }

    private newRow(
        batch: IngestionBatch,
        account: FinancialAccount,
        entry: PlannedItem,
        outcomes: ReadonlyMap<string, CategorizationOutcome>
    ): NewTransaction[] {
        const decision: Decision = entry.decision;
        if (decision.kind !== 'insert' && decision.kind !== 'supersede') {
            return [];
        }
        const superseding: Transaction | null = decision.kind === 'supersede' ? decision.file : null;
        return [
            {
                ...this.contentColumns(entry.item),
                ...this.categoryFields(entry, outcomes),
                ...this.provenance(batch, account, superseding),
                id: decision.id,
                externalId: entry.item.externalId
            }
        ];
    }

    private provenance(
        batch: IngestionBatch,
        account: FinancialAccount,
        superseding: Transaction | null
    ): Pick<
        NewTransaction,
        'companyId' | 'accountId' | 'source' | 'currency' | 'importId' | 'absorbedExternalId' | 'absorbedImportId' | 'isSample'
    > {
        return {
            companyId: account.companyId,
            accountId: account.id,
            source: batch.source,
            currency: account.currency,
            importId: batch.importId ?? null,
            absorbedExternalId: superseding?.externalId ?? null,
            absorbedImportId: superseding?.importId ?? null,
            isSample: batch.isSample ?? batch.source === TRANSACTION_SOURCES.sample
        };
    }

    private contentColumns(item: PreparedTransaction): Pick<NewTransaction, ContentColumn> {
        return {
            date: item.date,
            amountMinor: item.amountMinor,
            description: item.description,
            normalizedDescription: item.normalizedDescription,
            counterpartyName: item.counterpartyName,
            counterpartyKey: item.counterpartyKey,
            providerCategoryId: item.providerCategoryId,
            installmentNumber: item.installmentNumber,
            installmentTotal: item.installmentTotal
        };
    }

    private categoryFields(entry: PlannedItem, outcomes: ReadonlyMap<string, CategorizationOutcome>): CategoryFields {
        const decision: Decision = entry.decision;
        if (decision.kind === 'supersede' && decision.file.categorySource === CATEGORY_ORIGINS.user) {
            return { categoryId: decision.file.categoryId, categorySource: CATEGORY_ORIGINS.user, ruleId: decision.file.ruleId };
        }
        if (decision.kind === 'insert' && entry.item.chosenCategoryId !== null) {
            return { categoryId: entry.item.chosenCategoryId, categorySource: CATEGORY_ORIGINS.user, ruleId: null };
        }
        const outcome: CategorizationOutcome = outcomes.get(entry.item.externalId) ?? UNCATEGORIZED;
        return { categoryId: outcome.categoryId, categorySource: outcome.source, ruleId: outcome.ruleId };
    }

    private async apply(
        batch: IngestionBatch,
        entry: PlannedItem,
        inserted: ReadonlySet<string>,
        outcomes: ReadonlyMap<string, CategorizationOutcome>,
        similar: SimilarMatch[],
        changes: RecordImportChangeInput[]
    ): Promise<Counter> {
        const decision: Decision = entry.decision;
        const item: PreparedTransaction = entry.item;
        if (decision.kind === 'absorb') {
            await this.transactions.markAbsorbed(decision.target.id, item.externalId, batch.importId ?? null);
            return 'duplicates';
        }
        if (decision.kind === 'update') {
            await this.applyUpdate(batch, decision.row, item, outcomes.get(item.externalId), changes);
            return 'updated';
        }
        return this.applyRemaining(batch, entry, inserted, similar, changes);
    }

    private async applyUpdate(
        batch: IngestionBatch,
        row: Transaction,
        item: PreparedTransaction,
        outcome: CategorizationOutcome | undefined,
        changes: RecordImportChangeInput[]
    ): Promise<void> {
        await this.update(row, item, outcome);
        const importId: string | null = batch.importId ?? null;
        if (importId === null) {
            return;
        }
        changes.push({
            importId,
            transactionId: row.id,
            kind: IMPORT_CHANGE_KINDS.updated,
            beforeState: snapshotOfRow(row),
            afterState: updatedSnapshotOf(batch.source, row, item, outcome),
            categoryUpdated: outcome !== undefined
        });
    }

    private async applyRemaining(
        batch: IngestionBatch,
        entry: PlannedItem,
        inserted: ReadonlySet<string>,
        similar: SimilarMatch[],
        changes: RecordImportChangeInput[]
    ): Promise<Counter> {
        const decision: Decision = entry.decision;
        const item: PreparedTransaction = entry.item;
        if (decision.kind === 'supersede' && inserted.has(item.externalId)) {
            await this.transactions.markSuperseded(decision.file.id, decision.id);
            return 'superseded';
        }
        if (decision.kind === 'insert' && inserted.has(item.externalId)) {
            recordSimilar(decision, item, similar);
            return 'inserted';
        }
        this.recordMatched(batch, entry, changes);
        return this.alreadyThere(batch, decision) ? 'duplicates' : 'unchanged';
    }

    private recordMatched(batch: IngestionBatch, entry: PlannedItem, changes: RecordImportChangeInput[]): void {
        const importId: string | null = batch.importId ?? null;
        const matched: Transaction | null = entry.matched;
        if (importId === null || matched === null || !isFileSource(batch.source)) {
            return;
        }
        if (!isFileSource(matched.source) || matched.importId === importId) {
            return;
        }
        changes.push({
            importId,
            transactionId: matched.id,
            kind: IMPORT_CHANGE_KINDS.matched,
            beforeState: snapshotOfRow(matched),
            afterState: matchedSnapshotOf(batch.source, entry.item, matched),
            categoryUpdated: false
        });
    }

    private alreadyThere(batch: IngestionBatch, decision: Decision): boolean {
        return decision.kind === 'duplicate' || (decision.kind === 'unchanged' && isFileSource(batch.source));
    }

    private async update(row: Transaction, item: PreparedTransaction, outcome: CategorizationOutcome | undefined): Promise<void> {
        const category: Pick<TransactionPatch, 'categoryId' | 'categorySource' | 'ruleId'> =
            outcome === undefined ? {} : { categoryId: outcome.categoryId, categorySource: outcome.source, ruleId: outcome.ruleId };
        await this.transactions.patch(row.id, { ...this.contentColumns(item), ...category });
    }
}

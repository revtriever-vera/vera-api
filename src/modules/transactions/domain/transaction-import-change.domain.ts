import { Injectable } from '@nestjs/common';
import { TransactionImportChangesRepository } from '../repositories/transaction-import-changes.repository';
import { transactionSnapshotSchema } from '../validation/transaction-snapshot.schema';
import { chunkOf } from './collections';
import {
    IMPORT_CHANGE_KINDS,
    ImportChangeKind,
    INGESTION_CHUNK_SIZE,
    RecordImportChangeInput,
    TransactionImportChange,
    TransactionImportChangeRow,
    TransactionSnapshot
} from './transactions.types';

function toKind(value: string): ImportChangeKind {
    if (value === IMPORT_CHANGE_KINDS.updated) {
        return IMPORT_CHANGE_KINDS.updated;
    }
    return value === IMPORT_CHANGE_KINDS.identity ? IMPORT_CHANGE_KINDS.identity : IMPORT_CHANGE_KINDS.matched;
}

function toChange(row: TransactionImportChangeRow): TransactionImportChange {
    return {
        id: row.id,
        importId: row.importId,
        transactionId: row.transactionId,
        kind: toKind(row.kind),
        beforeState: transactionSnapshotSchema.parse(row.beforeState),
        afterState: transactionSnapshotSchema.parse(row.afterState),
        categoryUpdated: row.categoryUpdated,
        createdAt: row.createdAt
    };
}

@Injectable()
export class TransactionImportChangeDomain {
    public constructor(private readonly changes: TransactionImportChangesRepository) {}

    public async recordMany(entries: readonly RecordImportChangeInput[]): Promise<void> {
        if (entries.length === 0) {
            return;
        }
        for (const chunk of chunkOf(entries, INGESTION_CHUNK_SIZE)) {
            await this.changes.createManyIfAbsent(
                chunk.map((entry: RecordImportChangeInput) => ({
                    importId: entry.importId,
                    transactionId: entry.transactionId,
                    kind: entry.kind,
                    beforeState: JSON.stringify(entry.beforeState),
                    afterState: JSON.stringify(entry.afterState),
                    categoryUpdated: entry.categoryUpdated
                }))
            );
        }
    }

    public async listByImport(importId: string): Promise<TransactionImportChange[]> {
        const rows: TransactionImportChangeRow[] = await this.changes.listByImport(importId);
        return rows.map((row: TransactionImportChangeRow): TransactionImportChange => toChange(row));
    }

    public async listByTransactionIds(transactionIds: readonly string[]): Promise<TransactionImportChange[]> {
        if (transactionIds.length === 0) {
            return [];
        }
        const rows: TransactionImportChangeRow[] = [];
        for (const chunk of chunkOf(transactionIds, INGESTION_CHUNK_SIZE)) {
            rows.push(...(await this.changes.listByTransactionIds(chunk)));
        }
        return rows.map((row: TransactionImportChangeRow): TransactionImportChange => toChange(row));
    }

    public async findLinksByExternalIds(externalIds: readonly string[]): Promise<TransactionImportChange[]> {
        if (externalIds.length === 0) {
            return [];
        }
        const rows: TransactionImportChangeRow[] = [];
        for (const chunk of chunkOf(externalIds, INGESTION_CHUNK_SIZE)) {
            rows.push(...(await this.changes.findLinksByExternalIds(chunk)));
        }
        return rows.map((row: TransactionImportChangeRow): TransactionImportChange => toChange(row));
    }

    public async listPage(offset: number, size: number): Promise<TransactionImportChange[]> {
        const rows: TransactionImportChangeRow[] = await this.changes.listPage(offset, size);
        return rows.map((row: TransactionImportChangeRow): TransactionImportChange => toChange(row));
    }

    public async updateBeforeState(id: string, beforeState: TransactionSnapshot, categoryUpdated?: boolean): Promise<void> {
        const patch: { beforeState: string; categoryUpdated?: boolean } =
            categoryUpdated === undefined
                ? { beforeState: JSON.stringify(beforeState) }
                : { beforeState: JSON.stringify(beforeState), categoryUpdated };
        await this.changes.patch(id, patch);
    }

    public async promoteToUpdated(id: string, beforeState: TransactionSnapshot, categoryUpdated: boolean): Promise<void> {
        await this.changes.patch(id, {
            kind: IMPORT_CHANGE_KINDS.updated,
            beforeState: JSON.stringify(beforeState),
            categoryUpdated
        });
    }

    public async markAsIdentity(id: string): Promise<void> {
        await this.changes.patch(id, { kind: IMPORT_CHANGE_KINDS.identity });
    }

    public async removeByIds(ids: readonly string[]): Promise<number> {
        let removed: number = 0;
        for (const chunk of chunkOf(ids, INGESTION_CHUNK_SIZE)) {
            removed += await this.changes.softDeleteByIds(chunk);
        }
        return removed;
    }

    public async removeByImports(importIds: readonly string[]): Promise<number> {
        let removed: number = 0;
        for (const chunk of chunkOf(importIds, INGESTION_CHUNK_SIZE)) {
            removed += await this.changes.softDeleteByImports(chunk);
        }
        return removed;
    }
}

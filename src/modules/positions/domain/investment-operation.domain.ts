import { Injectable } from '@nestjs/common';
import { CreateOperationData, InvestmentOperationsRepository } from '../repositories/investment-operations.repository';
import { InvestmentOperation, MAX_OPERATIONS_PER_IMPORT } from './investment-operations.types';

@Injectable()
export class InvestmentOperationDomain {
    public constructor(private readonly operations: InvestmentOperationsRepository) {}

    public async insertMany(data: readonly CreateOperationData[]): Promise<InvestmentOperation[]> {
        return this.operations.insertMany(data);
    }

    public async existingFingerprints(fingerprints: readonly string[]): Promise<ReadonlySet<string>> {
        const rows: InvestmentOperation[] = await this.operations.findByFingerprints(fingerprints);
        return new Set(rows.map((row: InvestmentOperation): string => row.fingerprint));
    }

    public async listByImport(importId: string): Promise<InvestmentOperation[]> {
        return this.operations.listByImport(importId);
    }

    public async listAll(): Promise<InvestmentOperation[]> {
        return this.operations.listAll();
    }

    public async listEvery(): Promise<InvestmentOperation[]> {
        const rows: InvestmentOperation[] = [];
        let page: InvestmentOperation[] = await this.operations.listPage(0, MAX_OPERATIONS_PER_IMPORT);
        while (page.length > 0) {
            rows.push(...page);
            page = page.length < MAX_OPERATIONS_PER_IMPORT ? [] : await this.operations.listPage(rows.length, MAX_OPERATIONS_PER_IMPORT);
        }
        return rows;
    }

    public async listTradedBetween(from: string, to: string): Promise<InvestmentOperation[]> {
        return this.operations.listTradedBetween(from, to);
    }

    public async listEverything(): Promise<InvestmentOperation[]> {
        const all: InvestmentOperation[] = [];
        let afterId: string | null = null;
        for (;;) {
            const page: InvestmentOperation[] = await this.operations.listPageAfter(afterId, MAX_OPERATIONS_PER_IMPORT);
            all.push(...page);
            const last: InvestmentOperation | undefined = page.at(-1);
            if (page.length < MAX_OPERATIONS_PER_IMPORT || last === undefined) {
                return all;
            }
            afterId = last.id;
        }
    }

    public async listKindTradedBetween(kind: string, from: string, to: string): Promise<InvestmentOperation[]> {
        return this.operations.listKindTradedBetween(kind, from, to);
    }

    public async firstTradeDate(): Promise<string | null> {
        return this.operations.firstTradeDate();
    }

    public async firstKindTradeDate(kind: string): Promise<string | null> {
        return this.operations.firstKindTradeDate(kind);
    }

    public async hasAny(): Promise<boolean> {
        return this.operations.hasAny();
    }

    public async listMovesTradedAfter(assetId: string, holderUserId: string | null, after: string): Promise<InvestmentOperation[]> {
        return this.operations.listMovesTradedAfter(assetId, holderUserId, after);
    }

    public async listCreatedAfter(assetIds: readonly string[], after: Date): Promise<InvestmentOperation[]> {
        return this.operations.listCreatedAfter(assetIds, after);
    }

    public async latestTradeDates(assetIds: readonly string[], holderUserId: string | null): Promise<Map<string, string>> {
        return this.operations.latestTradeDates(assetIds, holderUserId);
    }

    public async countByImports(importIds: readonly string[]): Promise<Map<string, number>> {
        return this.operations.countByImports(importIds);
    }

    public async softDeleteByImport(importId: string): Promise<number> {
        return this.operations.softDeleteByImport(importId);
    }

    public async releaseHolder(userId: string): Promise<number> {
        return this.operations.releaseHolder(userId);
    }
}

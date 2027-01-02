import { Injectable } from '@nestjs/common';
import { MetricsService } from '../../../core/observability/metrics.service';
import { IngestionChannel, IngestionResult, TransactionSource } from '../domain/transactions.types';

const INGESTED_TOTAL: string = 'vera_transactions_ingested_total';
const RECATEGORIZED_TOTAL: string = 'vera_transactions_recategorized_total';
const NEW_TOTAL: string = 'vera_transactions_new_total';

export type RecategorizationOrigin = 'manual' | 'rule' | 'revert';

@Injectable()
export class TransactionsMetricsService {
    public constructor(private readonly metrics: MetricsService) {}

    public ingested(source: TransactionSource, result: IngestionResult): void {
        this.count(source, 'inserted', result.inserted);
        this.count(source, 'updated', result.updated);
        this.count(source, 'duplicate', result.duplicates);
        this.count(source, 'superseded', result.superseded);
        this.count(source, 'rejected', result.rejected);
    }

    public newTransactions(channel: IngestionChannel, bySource: ReadonlyMap<string, number>): void {
        for (const [origin, amount] of bySource) {
            if (amount > 0) {
                this.metrics.count(NEW_TOTAL, { channel, origin }, amount);
            }
        }
    }

    public recategorized(origin: RecategorizationOrigin, amount: number): void {
        if (amount > 0) {
            this.metrics.count(RECATEGORIZED_TOTAL, { origin }, amount);
        }
    }

    private count(source: TransactionSource, result: string, amount: number): void {
        if (amount > 0) {
            this.metrics.count(INGESTED_TOTAL, { source, result }, amount);
        }
    }
}

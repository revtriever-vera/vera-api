import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { IngestionResult, RuleRevertAction, TransactionSource } from '../domain/transactions.types';

const INGEST: string = 'transactions-ingest';
const RECATEGORIZE: string = 'transactions-recategorize';
const REMOVE: string = 'transactions-remove';
const PORT: string = 'transactions-port';
const SAMPLE: string = 'transactions-sample';

export type SampleAction = 'seeded' | 'cleared' | 'skipped';

@Injectable()
export class TransactionsLogService {
    public constructor(private readonly logService: LogService) {}

    public ingested(source: TransactionSource, accountId: string, result: IngestionResult, durationMs: number): void {
        this.logService.info({
            message: 'transactions ingested',
            identifier: INGEST,
            meta: {
                source,
                accountId,
                inserted: result.inserted,
                updated: result.updated,
                unchanged: result.unchanged,
                duplicates: result.duplicates,
                superseded: result.superseded,
                rejected: result.rejected,
                durationMs
            }
        });
    }

    public recategorized(transactionId: string, ruleCreated: boolean, recategorized: number): void {
        this.logService.info({
            message: 'transaction recategorized by the user',
            identifier: RECATEGORIZE,
            meta: { transactionId, ruleCreated, recategorized }
        });
    }

    public reverted(transactionId: string, ruleAction: RuleRevertAction): void {
        this.logService.info({
            message: 'transaction recategorization reverted by the user',
            identifier: RECATEGORIZE,
            meta: { transactionId, ruleAction }
        });
    }

    public groupCategorized(scope: string, ruleCreated: boolean, recategorized: number): void {
        this.logService.info({
            message: 'uncategorized group categorized by the user',
            identifier: RECATEGORIZE,
            meta: { scope, ruleCreated, recategorized }
        });
    }

    public removed(transactionId: string): void {
        this.logService.info({ message: 'transaction deleted by the user', identifier: REMOVE, meta: { transactionId } });
    }

    public portScope(scope: string, affected: number): void {
        this.logService.info({ message: 'recategorization port ran', identifier: PORT, meta: { scope, affected } });
    }

    public changeNotificationFailed(reason: string): void {
        this.logService.warn({ message: 'transactions change notification failed', identifier: PORT, meta: { scope: 'changed', reason } });
    }

    public recurringMarkFailed(reason: string): void {
        this.logService.warn({ message: 'recurring mark failed', identifier: PORT, meta: { scope: 'recurring_mark', reason } });
    }

    public sample(action: SampleAction, count: number): void {
        this.logService.info({ message: 'spending sample data', identifier: SAMPLE, meta: { action, count } });
    }
}

import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { TransactionDomain } from '../domain/transaction.domain';
import { toSource } from '../domain/transaction.mapper';
import { TransactionNotManualError } from '../domain/transactions.errors';
import { TRANSACTION_SOURCES, Transaction } from '../domain/transactions.types';
import { TransactionsChangedService } from './transactions-changed.service';
import { TransactionsLogService } from './transactions-log.service';

@Injectable()
export class TransactionRemovalService {
    public constructor(
        private readonly transactions: TransactionDomain,
        private readonly changed: TransactionsChangedService,
        private readonly logs: TransactionsLogService
    ) {}

    public async removeManual(id: string): Promise<void> {
        await this.softDeleteManual(id);
        this.logs.removed(id);
        await this.changed.notify();
    }

    @UsingTransaction()
    private async softDeleteManual(id: string): Promise<void> {
        const current: Transaction = await this.transactions.require(id);
        if (current.source !== TRANSACTION_SOURCES.manual) {
            throw new TransactionNotManualError(id, toSource(current.source));
        }
        await this.transactions.remove(id);
    }
}

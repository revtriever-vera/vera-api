import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTransaction } from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { TransactionDomain } from '../domain/transaction.domain';
import { TransactionNotFoundError, TransactionNotManualError } from '../domain/transactions.errors';
import { Transaction } from '../domain/transactions.types';
import { TransactionRemovalService } from './transaction-removal.service';
import { TransactionsChangedService } from './transactions-changed.service';
import { TransactionsLogService } from './transactions-log.service';

interface Built {
    readonly service: TransactionRemovalService;
    readonly remove: ReturnType<typeof vi.fn>;
    readonly notify: ReturnType<typeof vi.fn>;
    readonly removed: ReturnType<typeof vi.fn>;
}

function build(found: Transaction | null): Built {
    const remove: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const notify: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const removed: ReturnType<typeof vi.fn> = vi.fn();
    const require: ReturnType<typeof vi.fn> = vi
        .fn()
        .mockImplementation((id: string) => (found === null ? Promise.reject(new TransactionNotFoundError(id)) : Promise.resolve(found)));
    const service: TransactionRemovalService = new TransactionRemovalService(
        { require, remove } as unknown as TransactionDomain,
        { notify } as unknown as TransactionsChangedService,
        { removed } as unknown as TransactionsLogService
    );
    return { service, remove, notify, removed };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('TransactionRemovalService', () => {
    it('apaga o lançamento à mão, registra no log e avisa que as transações mudaram', async () => {
        const { service, remove, notify, removed } = build(makeTransaction({ id: 't1', source: 'manual' }));

        await service.removeManual('t1');

        expect(remove).toHaveBeenCalledWith('t1');
        expect(removed).toHaveBeenCalledWith('t1');
        expect(notify).toHaveBeenCalledTimes(1);
    });

    it('recusa com 409 a transação de outra fonte, sem apagar nem avisar', async () => {
        const { service, remove, notify } = build(makeTransaction({ id: 't2', source: 'pluggy' }));

        await expect(service.removeManual('t2')).rejects.toSatisfy(
            (error: unknown) => error instanceof TransactionNotManualError && error.meta?.['source'] === 'bank_connection'
        );
        expect(remove).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    });

    it('a id que não existe na conta responde 404, sem avisar', async () => {
        const { service, remove, notify } = build(null);

        await expect(service.removeManual('t3')).rejects.toBeInstanceOf(TransactionNotFoundError);
        expect(remove).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
    });
});

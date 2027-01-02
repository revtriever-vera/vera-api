import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFinancialAccount } from '../../../../test/support/spending-factories';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionImportDomain } from '../domain/transaction-import.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { FinancialAccountService } from './financial-account.service';
import { TransactionsChangedService } from './transactions-changed.service';

function build(): {
    service: FinancialAccountService;
    accounts: Record<string, ReturnType<typeof vi.fn>>;
    transactions: Record<string, ReturnType<typeof vi.fn>>;
    imports: Record<string, ReturnType<typeof vi.fn>>;
    notify: ReturnType<typeof vi.fn>;
} {
    const accounts: Record<string, ReturnType<typeof vi.fn>> = {
        upsertProvider: vi.fn().mockResolvedValue(makeFinancialAccount({ id: 'p' })),
        createFile: vi.fn().mockResolvedValue(makeFinancialAccount({ id: 'f' })),
        fillNumberLast4IfEmpty: vi.fn().mockResolvedValue(makeFinancialAccount({ id: 'f', numberLast4: '4321' })),
        clearNumberLast4If: vi.fn().mockResolvedValue(true),
        lockCompany: vi.fn().mockResolvedValue(undefined),
        find: vi
            .fn()
            .mockImplementation((id: string) =>
                Promise.resolve(makeFinancialAccount({ id, provider: id === 'p' ? 'pluggy' : null, externalId: id === 'p' ? 'x' : null }))
            ),
        require: vi
            .fn()
            .mockImplementation((id: string) =>
                Promise.resolve(makeFinancialAccount({ id, provider: id === 'p' ? 'pluggy' : null, externalId: id === 'p' ? 'x' : null }))
            ),
        findByIds: vi
            .fn()
            .mockResolvedValue([makeFinancialAccount({ id: 'p', provider: 'pluggy', externalId: 'x' }), makeFinancialAccount({ id: 'f' })]),
        listAll: vi.fn().mockResolvedValue([makeFinancialAccount({ id: 'f' })]),
        removeMany: vi.fn().mockImplementation((ids: string[]) => Promise.resolve(ids.map((id: string) => makeFinancialAccount({ id }))))
    };
    const transactions: Record<string, ReturnType<typeof vi.fn>> = {
        hasAnyByAccountExcludingImport: vi.fn().mockResolvedValue(false),
        removeByAccounts: vi.fn().mockResolvedValue(4)
    };
    const imports: Record<string, ReturnType<typeof vi.fn>> = {
        listActiveIdsByAccount: vi.fn().mockResolvedValue(['imp-prev']),
        hasActiveByAccountExcluding: vi.fn().mockResolvedValue(false),
        removeByAccounts: vi.fn().mockResolvedValue(undefined)
    };
    const notify: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const service: FinancialAccountService = new FinancialAccountService(
        accounts as unknown as FinancialAccountDomain,
        transactions as unknown as TransactionDomain,
        imports as unknown as TransactionImportDomain,
        { notify } as unknown as TransactionsChangedService
    );
    return { service, accounts, transactions, imports, notify };
}

beforeEach(() => {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
});

describe('FinancialAccountService', () => {
    it('cria e atualiza contas pelo domínio', async () => {
        const { service, accounts } = build();

        const provider = await service.upsertProviderAccount({
            provider: 'pluggy',
            externalId: 'x',
            kind: 'checking',
            name: 'Itaú',
            currency: 'BRL'
        });
        const file = await service.createFileAccount({ kind: 'checking', name: 'Extrato', currency: 'BRL' });

        expect(provider.id).toBe('p');
        expect(file.id).toBe('f');
        expect(accounts['upsertProvider']).toHaveBeenCalled();
        expect(accounts['createFile']).toHaveBeenCalled();
        await expect(service.requireById('p')).resolves.toMatchObject({ id: 'p' });
    });

    it('removeProviderAccounts apaga transações, lotes e só as contas da Pluggy', async () => {
        const { service, accounts, transactions, imports, notify } = build();

        const removed: number = await service.removeProviderAccounts(['p', 'f']);

        expect(notify).toHaveBeenCalledTimes(1);
        expect(removed).toBe(1);
        expect(transactions['removeByAccounts']).toHaveBeenCalledWith(['p']);
        expect(imports['removeByAccounts']).toHaveBeenCalledWith(['p']);
        expect(accounts['removeMany']).toHaveBeenCalledWith(['p']);
    });

    it('removeFileAccount apaga a conta de arquivo com as transações e os lotes', async () => {
        const { service, accounts, transactions, imports } = build();

        await service.removeFileAccount('f');

        expect(transactions['removeByAccounts']).toHaveBeenCalledWith(['f']);
        expect(imports['removeByAccounts']).toHaveBeenCalledWith(['f']);
        expect(accounts['removeMany']).toHaveBeenCalledWith(['f']);
    });

    it('removeFileAccount recusa conta que vem de uma conexão e não apaga nada', async () => {
        const { service, transactions } = build();

        await expect(service.removeFileAccount('p')).rejects.toMatchObject({ code: 'transactions.account_managed_by_connection' });
        expect(transactions['removeByAccounts']).not.toHaveBeenCalled();
    });

    it('removeFileAccountIfUnused apaga sob trava só quando não há outro lote ativo nem lançamento de outro lote', async () => {
        const unused = build();
        await expect(unused.service.removeFileAccountIfUnused('f', 'imp-fail')).resolves.toBe(true);
        expect(unused.accounts['lockCompany']).toHaveBeenCalledTimes(1);
        expect(unused.imports['hasActiveByAccountExcluding']).toHaveBeenCalledWith('f', ['imp-fail']);
        expect(unused.transactions['hasAnyByAccountExcludingImport']).toHaveBeenCalledWith('f', 'imp-fail');
        expect(unused.accounts['removeMany']).toHaveBeenCalledWith(['f']);

        const activeImport = build();
        activeImport.imports['hasActiveByAccountExcluding']?.mockResolvedValueOnce(true);
        await expect(activeImport.service.removeFileAccountIfUnused('f', 'imp-fail')).resolves.toBe(false);
        expect(activeImport.accounts['removeMany']).not.toHaveBeenCalled();

        const otherTx = build();
        otherTx.transactions['hasAnyByAccountExcludingImport']?.mockResolvedValueOnce(true);
        await expect(otherTx.service.removeFileAccountIfUnused('f', 'imp-fail')).resolves.toBe(false);
        expect(otherTx.accounts['removeMany']).not.toHaveBeenCalled();

        const provider = build();
        await expect(provider.service.removeFileAccountIfUnused('p', 'imp-fail')).rejects.toMatchObject({
            code: 'transactions.account_managed_by_connection'
        });
        expect(provider.accounts['removeMany']).not.toHaveBeenCalled();

        const missing = build();
        missing.accounts['find']?.mockResolvedValueOnce(null);
        await expect(missing.service.removeFileAccountIfUnused('f', 'imp-fail')).resolves.toBe(false);
        expect(missing.imports['removeByAccounts']).toHaveBeenCalledWith(['f']);
        expect(missing.accounts['removeMany']).not.toHaveBeenCalled();
    });

    it('lista as contas da empresa pelo domínio', async () => {
        const { service } = build();

        await expect(service.list()).resolves.toHaveLength(1);
    });

    it('reserva o final quando vazio e devolve reserva nula quando a conta já tinha final', async () => {
        const { service, accounts, imports } = build();
        const order: string[] = [];
        accounts['lockCompany']?.mockImplementation(() => {
            order.push('lock');
            return Promise.resolve();
        });

        const reserved = await service.reserveNumberLast4('f', '4321');
        const result = await service.withAccountLock(() => {
            order.push('work');
            return Promise.resolve('ok');
        });

        expect(reserved).toEqual({
            account: expect.objectContaining({ id: 'f', numberLast4: '4321' }),
            reservation: { numberLast4: '4321', priorImportIds: ['imp-prev'] }
        });
        expect(imports['listActiveIdsByAccount']).toHaveBeenCalledWith('f');
        expect(accounts['fillNumberLast4IfEmpty']).toHaveBeenCalledWith('f', '4321');
        expect(result).toBe('ok');
        expect(order).toEqual(['lock', 'work']);

        accounts['fillNumberLast4IfEmpty']?.mockResolvedValueOnce(null);
        const alreadySet = await service.reserveNumberLast4('f', '4321');
        expect(alreadySet).toEqual({ account: expect.objectContaining({ id: 'f' }), reservation: null });
    });

    it('libera o final reservado só quando nenhum outro envio ativo usou a conta depois', async () => {
        const { service, accounts, imports } = build();
        const reservation = { numberLast4: '4321', priorImportIds: ['imp-prev'] };

        await expect(service.releaseNumberLast4('f', reservation, 'imp-fail')).resolves.toBe(true);
        expect(accounts['lockCompany']).toHaveBeenCalledTimes(1);
        expect(imports['hasActiveByAccountExcluding']).toHaveBeenCalledWith('f', ['imp-prev', 'imp-fail']);
        expect(accounts['clearNumberLast4If']).toHaveBeenCalledWith('f', '4321');

        accounts['clearNumberLast4If']?.mockClear();
        imports['hasActiveByAccountExcluding']?.mockResolvedValueOnce(true);

        await expect(service.releaseNumberLast4('f', reservation, 'imp-fail')).resolves.toBe(false);
        expect(accounts['clearNumberLast4If']).not.toHaveBeenCalled();
    });
});

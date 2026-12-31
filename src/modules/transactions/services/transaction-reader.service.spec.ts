import { describe, expect, it, vi } from 'vitest';
import { makeFinancialAccount, makeTransaction } from '../../../../test/support/spending-factories';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { Transaction, TransactionFilter } from '../domain/transactions.types';
import { TransactionReaderService } from './transaction-reader.service';

const FILTER: TransactionFilter = { fromDate: '2026-09-01', toDate: '2026-09-30' };

async function collect(service: TransactionReaderService): Promise<number[]> {
    const sizes: number[] = [];
    for await (const page of service.pagesForExport(FILTER)) {
        sizes.push(page.length);
    }
    return sizes;
}

describe('TransactionReaderService.pagesForExport', () => {
    it('devolve páginas de 1.000 com cursor pela data e id da última linha, e a última página curta encerra', async () => {
        const full: Transaction[] = Array.from({ length: 1000 }, (_, index: number) =>
            makeTransaction({ id: `id-${String(index)}`, accountId: 'a1' })
        );
        const listAfter: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(full)
            .mockResolvedValueOnce([makeTransaction({ accountId: 'a1' })]);
        const service: TransactionReaderService = new TransactionReaderService(
            { listAfter } as unknown as TransactionDomain,
            {
                findByIds: vi.fn().mockResolvedValue([makeFinancialAccount({ id: 'a1', name: 'Itaú' })])
            } as unknown as FinancialAccountDomain
        );

        const sizes: number[] = await collect(service);

        expect(sizes).toEqual([1000, 1]);
        expect(listAfter).toHaveBeenNthCalledWith(1, FILTER, null, 1000);
        expect(listAfter).toHaveBeenNthCalledWith(2, FILTER, { date: '2026-09-10', id: 'id-999' }, 1000);
    });

    it('traz o nome da conta e a visão de exportação de cada linha', async () => {
        const row: Transaction = makeTransaction({
            accountId: 'a1',
            amountMinor: '-1234',
            counterpartyName: 'Maria',
            categorySource: 'user',
            source: 'pluggy'
        });
        const bankRow: Transaction = makeTransaction({
            id: 't2',
            accountId: 'a1',
            amountMinor: '-5678',
            source: 'bank_connection'
        });
        const service: TransactionReaderService = new TransactionReaderService(
            { listAfter: vi.fn().mockResolvedValueOnce([row, bankRow]) } as unknown as TransactionDomain,
            {
                findByIds: vi.fn().mockResolvedValue([makeFinancialAccount({ id: 'a1', name: 'Itaú', institutionName: 'Itaú Unibanco' })])
            } as unknown as FinancialAccountDomain
        );

        const pages = [];
        for await (const page of service.pagesForExport(FILTER)) {
            pages.push(page);
        }

        expect(pages[0]?.[0]).toMatchObject({
            accountName: 'Itaú',
            institutionName: 'Itaú Unibanco',
            amountMinor: -1234,
            counterpartyName: 'Maria',
            categorySource: 'user',
            source: 'bank_connection',
            date: '2026-09-10'
        });
        expect(pages[0]?.[1]).toMatchObject({ amountMinor: -5678, source: 'bank_connection' });
    });

    it('sem linhas não devolve página', async () => {
        const service: TransactionReaderService = new TransactionReaderService(
            { listAfter: vi.fn().mockResolvedValue([]) } as unknown as TransactionDomain,
            {} as unknown as FinancialAccountDomain
        );

        await expect(collect(service)).resolves.toEqual([]);
    });
});

describe('TransactionReaderService.countForExport', () => {
    it('conta as linhas do filtro pelos totais', async () => {
        const totals = vi.fn().mockResolvedValue({ count: 42, inMinor: 0, outMinor: 0 });
        const service: TransactionReaderService = new TransactionReaderService(
            { totals } as unknown as TransactionDomain,
            {} as unknown as FinancialAccountDomain
        );

        await expect(service.countForExport(FILTER)).resolves.toBe(42);
        expect(totals).toHaveBeenCalledWith(FILTER);
    });
});

describe('TransactionReaderService para recorrências', () => {
    it('pagina a janela por cursor e devolve só o que o detector precisa, sem consultar contas', async () => {
        const full: Transaction[] = Array.from({ length: 1000 }, (_, index: number) => makeTransaction({ id: `id-${String(index)}` }));
        const listAfter: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(full)
            .mockResolvedValueOnce([makeTransaction({ amountMinor: '-5590', categorySource: 'dictionary', installmentTotal: 3 })]);
        const service: TransactionReaderService = new TransactionReaderService(
            { listAfter } as unknown as TransactionDomain,
            {} as unknown as FinancialAccountDomain
        );

        const pages = [];
        for await (const page of service.pagesForRecurrence('2025-10-01', '2026-11-23')) {
            pages.push(page);
        }

        expect(pages.map((page) => page.length)).toEqual([1000, 1]);
        expect(listAfter).toHaveBeenNthCalledWith(1, { fromDate: '2025-10-01', toDate: '2026-11-23' }, null, 1000);
        expect(listAfter).toHaveBeenNthCalledWith(
            2,
            { fromDate: '2025-10-01', toDate: '2026-11-23' },
            { date: '2026-09-10', id: 'id-999' },
            1000
        );
        expect(pages[1]?.[0]).toMatchObject({ amountMinor: -5590, categorySource: 'dictionary', installmentTotal: 3, isSample: false });
    });

    it('lê por ids com a mesma forma', async () => {
        const listByIds: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([makeTransaction({ id: 'x', counterpartyKey: 'cp-1' })]);
        const service: TransactionReaderService = new TransactionReaderService(
            { listByIds } as unknown as TransactionDomain,
            {} as unknown as FinancialAccountDomain
        );

        await expect(service.findForRecurrence(['x'])).resolves.toMatchObject([{ id: 'x', counterpartyKey: 'cp-1' }]);
        expect(listByIds).toHaveBeenCalledWith(['x']);
    });
});

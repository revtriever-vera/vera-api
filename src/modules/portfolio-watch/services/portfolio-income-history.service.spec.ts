import { describe, expect, it, vi } from 'vitest';
import { InvestmentOperationsReaderService, OperationRecord } from '../../positions/services/investment-operations-reader.service';
import { ReviewLedgerEntry } from '../domain/monthly-review.types';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import { monthIncomeOf } from '../domain/review-income';
import { PortfolioIncomeHistoryService } from './portfolio-income-history.service';

function income(tradeDate: string, grossMinor: number, withheldTaxMinor: number | null = null): OperationRecord {
    return {
        assetId: 'a1',
        holderUserId: null,
        kind: 'income',
        tradeDate,
        settlementDate: null,
        quantity: '100',
        grossMinor,
        feesMinor: 0,
        withheldTaxMinor,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: false
    };
}

const OPERATIONS: Record<string, OperationRecord[]> = { '2026-09-01': [income('2026-09-15', 5000, 750)] };
const LEDGER: Record<string, ReviewLedgerEntry[]> = {
    '2026-09-01': [{ assetId: 'a1', amountMinor: 9999, currency: 'BRL' }],
    '2026-10-01': [{ assetId: 'a2', amountMinor: 7800, currency: 'BRL' }]
};

function build(firstTrade: string | null, firstPayment: string | null, firstIncome: string | null = firstTrade) {
    const incomeTradedBetween = vi.fn((from: string) => Promise.resolve(OPERATIONS[from] ?? []));
    const paidBetween = vi.fn((from: string) => Promise.resolve(LEDGER[from] ?? []));
    const service = new PortfolioIncomeHistoryService(
        {
            incomeTradedBetween,
            firstTradeDate: vi.fn().mockResolvedValue(firstTrade),
            firstIncomeDate: vi.fn().mockResolvedValue(firstIncome)
        } as unknown as InvestmentOperationsReaderService,
        { paidBetween, firstPaymentDate: vi.fn().mockResolvedValue(firstPayment) } as unknown as PortfolioIncomeLedgerDomain
    );
    return { service, incomeTradedBetween, paidBetween };
}

describe('PortfolioIncomeHistoryService', () => {
    it('o primeiro mês é o mais antigo entre a operação importada e o provento registrado', async () => {
        expect(await build('2025-03-10', '2026-01-02').service.firstMonth()).toBe('2025-03');
        expect(await build(null, '2026-01-02').service.firstMonth()).toBe('2026-01');
        expect(await build(null, null).service.firstMonth()).toBeNull();
    });

    it('sem provento importado, as compras não contam: o primeiro mês é o do provento registrado (#517)', async () => {
        expect(await build('2025-03-10', '2026-01-02', null).service.firstMonth()).toBe('2026-01');
        expect(await build('2025-03-10', null, null).service.firstMonth()).toBeNull();
    });

    it('lê cada mês pelo seu período e aplica a regra do Raio-X: importado primeiro, estimado depois', async () => {
        const { service, incomeTradedBetween, paidBetween } = build('2026-01-05', null);

        const result = await service.monthly(['2026-09', '2026-10', '2026-11'], 'BRL');

        expect(incomeTradedBetween).toHaveBeenCalledWith('2026-09-01', '2026-09-30');
        expect(paidBetween).toHaveBeenCalledWith('2026-11-01', '2026-11-30');
        expect(result[0]?.amountMinor).toBe(
            monthIncomeOf(OPERATIONS['2026-09-01'] ?? [], LEDGER['2026-09-01'] ?? [], 'BRL').result.amountMinor
        );
        expect(result).toEqual([
            { month: '2026-09', amountMinor: 4250, source: 'operations', hasIncome: true, excludedCount: 0 },
            { month: '2026-10', amountMinor: 7800, source: 'ledger', hasIncome: true, excludedCount: 0 },
            { month: '2026-11', amountMinor: 0, source: 'ledger', hasIncome: false, excludedCount: 0 }
        ]);
    });
});

import { describe, expect, it, vi } from 'vitest';
import { InvestmentOperationDomain } from '../domain/investment-operation.domain';
import { InvestmentOperation } from '../domain/investment-operations.types';
import { InvestmentOperationsReaderService, LedgerOperation } from './investment-operations-reader.service';

function row(id: string, extra: Partial<InvestmentOperation> = {}): InvestmentOperation {
    return {
        id,
        companyId: 'company-1',
        importId: 'import-1',
        assetId: 'asset-1',
        holderUserId: 'person-1',
        kind: 'buy',
        incomeKind: null,
        tradeDate: new Date('2025-02-10T00:00:00'),
        settlementDate: new Date('2025-02-12T00:00:00'),
        lineNumber: 3,
        quantity: '100.0000000000',
        unitPrice: '40.00000000',
        grossMinor: '400000',
        feesMinor: '150',
        withheldTaxMinor: null,
        currency: 'BRL',
        fxRate: null,
        grossBrlMinor: null,
        dayTrade: false,
        appliedToPosition: false,
        fingerprint: `fp-${id}`,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        ...extra
    };
}

describe('InvestmentOperationsReaderService.ledger', () => {
    it('reads every operation with holder, price and line, the unknown price as null', async () => {
        const listEverything: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValue([
                row('a'),
                row('b', { kind: 'income', incomeKind: 'jcp', unitPrice: '0.00000000' }),
                row('c', { kind: 'unknown' })
            ]);
        const reader: InvestmentOperationsReaderService = new InvestmentOperationsReaderService({
            listEverything
        } as unknown as InvestmentOperationDomain);

        const ledger: LedgerOperation[] = await reader.ledger();

        expect(ledger).toEqual([
            {
                id: 'a',
                assetId: 'asset-1',
                holderUserId: 'person-1',
                kind: 'buy',
                incomeKind: null,
                tradeDate: '2025-02-10',
                settlementDate: '2025-02-12',
                lineNumber: 3,
                quantity: '100',
                unitPrice: '40',
                grossMinor: 400000,
                feesMinor: 150,
                withheldTaxMinor: null,
                currency: 'BRL',
                grossBrlMinor: null,
                appliedToPosition: false
            },
            expect.objectContaining({ id: 'b', kind: 'income', incomeKind: 'jcp', unitPrice: null })
        ]);
    });
});

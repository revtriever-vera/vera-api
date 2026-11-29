import { describe, expect, it, vi } from 'vitest';
import { InvestmentOperationsRepository } from '../repositories/investment-operations.repository';
import { InvestmentOperationDomain } from './investment-operation.domain';
import { InvestmentOperation } from './investment-operations.types';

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

describe('InvestmentOperationDomain.listEverything', () => {
    it('pages by id until a short page, so no operation is cut', async () => {
        const full: InvestmentOperation[] = Array.from({ length: 5000 }, (_: unknown, index: number) =>
            row(`id-${String(index).padStart(5, '0')}`)
        );
        const listPageAfter: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(full)
            .mockResolvedValueOnce([row('id-z')]);
        const domain: InvestmentOperationDomain = new InvestmentOperationDomain({
            listPageAfter
        } as unknown as InvestmentOperationsRepository);

        const all: InvestmentOperation[] = await domain.listEverything();

        expect(all).toHaveLength(5001);
        expect(listPageAfter).toHaveBeenNthCalledWith(1, null, 5000);
        expect(listPageAfter).toHaveBeenNthCalledWith(2, 'id-04999', 5000);
    });
});

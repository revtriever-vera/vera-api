import type { MonthCoverage } from '../../src/modules/spending-summary/domain/month-coverage.types';
import { calculateSurplus } from '../../src/modules/spending-summary/domain/monthly-surplus';
import type { MonthlySurplus, SurplusTransaction } from '../../src/modules/spending-summary/domain/monthly-surplus.types';

export function row(id: string, date: string, amountMinor: number, overrides: Partial<SurplusTransaction> = {}): SurplusTransaction {
    return {
        id,
        date,
        amountMinor,
        description: id,
        normalizedDescription: id.toUpperCase(),
        accountId: 'checking',
        categoryId: null,
        categoryKind: null,
        categoryKey: null,
        counterpartyKey: null,
        isCard: false,
        numberLast4: null,
        institutionName: null,
        ...overrides
    };
}

export const COMPLETE: MonthCoverage = { confirmed: false, revision: null, complete: true, incompleteAccountIds: [] };
export const DECEMBER: string = '2026-12';
export const NOVEMBER: string = '2026-11';

export function salary(amountMinor: number = 500_000): SurplusTransaction {
    return row('salary', '2026-12-02', amountMinor, { categoryKind: 'income', categoryKey: 'income' });
}

export function payment(amountMinor: number = 250_000, date: string = '2026-12-10', id: string = 'payment'): SurplusTransaction {
    return row(id, date, -amountMinor, { categoryKind: 'transfer', categoryKey: 'card_payment', description: 'PAGAMENTO FATURA' });
}

export function card(id: string, date: string, amountMinor: number, accountId: string = 'card'): SurplusTransaction {
    return row(id, date, amountMinor, {
        isCard: true,
        accountId,
        numberLast4: accountId === 'card' ? '1234' : '4321'
    });
}

export function december(...rows: SurplusTransaction[]): MonthlySurplus {
    return calculateSurplus(DECEMBER, rows, COMPLETE);
}

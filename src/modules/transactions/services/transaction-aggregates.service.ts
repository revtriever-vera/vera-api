import { Injectable } from '@nestjs/common';
import { TransactionDomain } from '../domain/transaction.domain';
import { CategoryNet, DateRange, MonthlyCategoryNet, MonthRange } from '../domain/transactions.types';

export type { CategoryNet, DateRange, MonthlyCategoryNet, MonthRange };

@Injectable()
export class TransactionAggregatesService {
    public constructor(private readonly transactions: TransactionDomain) {}

    public async monthlyNetByCategory(range: MonthRange): Promise<readonly MonthlyCategoryNet[]> {
        return this.transactions.monthlyNetByCategory(range);
    }

    public async monthsWithData(range: MonthRange): Promise<readonly string[]> {
        return this.transactions.monthsWithData(range);
    }

    public async excludedCurrencyCount(month: string): Promise<number> {
        return this.transactions.countOtherCurrencies(month);
    }

    /** Soma por categoria das transações reais (sem as de exemplo) em reais, entre as duas datas inclusive, com o sinal do agregado mensal. */
    public async realNetByCategoryBetween(range: DateRange): Promise<readonly CategoryNet[]> {
        return this.transactions.realNetByCategoryBetween(range);
    }

    /** Data da transação real mais recente até `toDate` inclusive, ou null sem nenhuma. */
    public async latestRealDateUntil(toDate: string): Promise<string | null> {
        return this.transactions.latestRealDateUntil(toDate);
    }
}

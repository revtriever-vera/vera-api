import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { DatedLedgerEntry } from './evolution.types';
import { ReviewLedgerEntry } from './monthly-review.types';
import { PortfolioIncomeLedgerRepository } from '../repositories/portfolio-income-ledger.repository';
import { IncomeLedgerEntry, IncomeLedgerRow } from './portfolio-watch.types';

@Injectable()
export class PortfolioIncomeLedgerDomain {
    public constructor(private readonly ledger: PortfolioIncomeLedgerRepository) {}

    public async record(entry: IncomeLedgerEntry): Promise<boolean> {
        return this.ledger.recordIfAbsent(entry);
    }

    public async paidBetween(from: string, to: string): Promise<ReviewLedgerEntry[]> {
        const rows: IncomeLedgerRow[] = await this.ledger.listPaidBetween(from, to);
        return rows.map((row: IncomeLedgerRow): ReviewLedgerEntry => ({
            assetId: row.assetId,
            amountMinor: Number(row.amountMinor),
            currency: row.currency
        }));
    }

    public async firstPaymentDate(): Promise<string | null> {
        return this.ledger.firstPaymentDate();
    }

    public async datedPaidBetween(from: string, to: string): Promise<DatedLedgerEntry[]> {
        const rows: IncomeLedgerRow[] = await this.ledger.listPaidBetween(from, to);
        return rows.flatMap((row: IncomeLedgerRow): DatedLedgerEntry[] =>
            row.paymentDate === null
                ? []
                : [
                      {
                          assetId: row.assetId,
                          amountMinor: Number(row.amountMinor),
                          currency: row.currency,
                          paymentDate: DateUtil.onlyLocalDateString(new Date(row.paymentDate))
                      }
                  ]
        );
    }

    public async listPage(offset: number, limit: number): Promise<IncomeLedgerRow[]> {
        return this.ledger.listPage(offset, limit);
    }

    public async eraseAll(): Promise<number> {
        return this.ledger.eraseAll();
    }

    public async hasAny(): Promise<boolean> {
        return this.ledger.hasAny();
    }
}

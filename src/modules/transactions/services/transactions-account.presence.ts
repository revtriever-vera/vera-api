import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { TransactionDomain } from '../domain/transaction.domain';

export const TRANSACTIONS_PRESENCE_AREA: string = 'transactions';

@Injectable()
export class TransactionsAccountPresence extends AccountDataPresencePort {
    public readonly area: string = TRANSACTIONS_PRESENCE_AREA;

    public constructor(private readonly transactions: TransactionDomain) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return this.transactions.hasReal();
    }
}

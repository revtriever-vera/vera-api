import { Injectable } from '@nestjs/common';
import { ProviderDisabledError } from '../domain/bank-connections.errors';
import { MalvoAccount, MalvoClientPort, MalvoItem, MalvoTransactionPage, MalvoTransactionQuery } from '../ports/malvo-client.port';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

@Injectable()
export class DisabledMalvoClientDriver extends MalvoClientPort {
    public authenticate(_credentials: MalvoCredentialsPlain): Promise<MalvoSession> {
        return Promise.reject(new ProviderDisabledError());
    }

    public getItem(_session: MalvoSession, _itemId: string): Promise<MalvoItem | null> {
        return Promise.reject(new ProviderDisabledError());
    }

    public listAccounts(_session: MalvoSession, _itemId: string): Promise<readonly MalvoAccount[]> {
        return Promise.reject(new ProviderDisabledError());
    }

    public listTransactions(_session: MalvoSession, _query: MalvoTransactionQuery): Promise<MalvoTransactionPage> {
        return Promise.reject(new ProviderDisabledError());
    }
}

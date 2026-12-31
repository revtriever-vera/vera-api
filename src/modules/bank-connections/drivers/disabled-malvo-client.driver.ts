import { Injectable } from '@nestjs/common';
import { ProviderDisabledError } from '../domain/bank-connections.errors';
import {
    MalvoAccount,
    MalvoClientPort,
    MalvoConnector,
    MalvoConnectorsQuery,
    MalvoCreateItemInput,
    MalvoItem,
    MalvoItemWithAuthorization,
    MalvoTransactionPage,
    MalvoTransactionQuery
} from '../ports/malvo-client.port';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

@Injectable()
export class DisabledMalvoClientDriver extends MalvoClientPort {
    public authenticate(_credentials: MalvoCredentialsPlain): Promise<MalvoSession> {
        return Promise.reject(new ProviderDisabledError());
    }

    public listConnectors(_session: MalvoSession, _query: MalvoConnectorsQuery): Promise<readonly MalvoConnector[]> {
        return Promise.reject(new ProviderDisabledError());
    }

    public createItem(_session: MalvoSession, _input: MalvoCreateItemInput): Promise<MalvoItemWithAuthorization> {
        return Promise.reject(new ProviderDisabledError());
    }

    public reauthorizeItem(
        _session: MalvoSession,
        _itemId: string,
        _oauthRedirectUri: string | null
    ): Promise<MalvoItemWithAuthorization> {
        return Promise.reject(new ProviderDisabledError());
    }

    public deleteItem(_session: MalvoSession, _itemId: string): Promise<void> {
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

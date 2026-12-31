import { Injectable } from '@nestjs/common';
import { FinancialAccount, FinancialAccountService } from '../../transactions/services/financial-account.service';
import { BankConnection, BankConnectionAccount } from '../domain/bank-connections.types';
import { ConnectionLinkDomain } from '../domain/connection-link.domain';
import { mapAccount } from '../domain/malvo-account.mapper';
import { errorNameOf, isFatalSyncError } from '../domain/sync-failure';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAccount, MalvoClientPort } from '../ports/malvo-client.port';
import { BankConnectionsLogService } from './bank-connections-log.service';

export interface LinkedMalvoAccount {
    readonly link: BankConnectionAccount;
    readonly account: MalvoAccount;
    readonly local: FinancialAccount;
}

export interface LinkedAccounts {
    readonly linked: readonly LinkedMalvoAccount[];
    readonly failed: number;
    readonly failure: unknown;
}

type LinkResult = { readonly ok: true; readonly account: LinkedMalvoAccount } | { readonly ok: false; readonly error: unknown };

@Injectable()
export class MalvoAccountSyncService {
    public constructor(
        private readonly client: MalvoClientPort,
        private readonly accounts: FinancialAccountService,
        private readonly links: ConnectionLinkDomain,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async sync(connection: BankConnection, session: MalvoSession): Promise<LinkedAccounts> {
        if (connection.externalItemId === null) {
            return { linked: [], failed: 0, failure: null };
        }
        const listed: readonly MalvoAccount[] = await this.client.listAccounts(session, connection.externalItemId);
        const linked: LinkedMalvoAccount[] = [];
        let failed: number = 0;
        let failure: unknown = null;
        for (const account of listed) {
            const result: LinkResult = await this.linkOne(connection, account);
            if (!result.ok) {
                failed += 1;
                failure = failure ?? result.error;
                continue;
            }
            linked.push(result.account);
        }
        return { linked, failed, failure };
    }

    private async linkOne(connection: BankConnection, account: MalvoAccount): Promise<LinkResult> {
        try {
            const local: FinancialAccount = await this.accounts.upsertProviderAccount(
                mapAccount(account, connection.connectorName, connection.institutionLogoUrl)
            );
            const link: BankConnectionAccount = await this.links.link(connection.id, local.id, account.id);
            return { ok: true, account: { link, account, local } };
        } catch (error: unknown) {
            if (isFatalSyncError(error)) {
                throw error;
            }
            this.logs.syncAccountFailed(connection.id, errorNameOf(error));
            return { ok: false, error };
        }
    }
}

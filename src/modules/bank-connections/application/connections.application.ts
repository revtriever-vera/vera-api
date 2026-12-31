import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { FinancialAccountService } from '../../transactions/services/financial-account.service';
import { BankConnectionDomain, Disconnection } from '../domain/bank-connection.domain';
import { ConnectionView, CredentialsView } from '../domain/bank-connections.types';
import { UNCONFIGURED_CREDENTIALS } from '../domain/connection.mapper';
import { ConnectionViewService } from '../services/connection-view.service';

export interface ConnectionsOverview {
    readonly credentials: CredentialsView;
    readonly connections: ConnectionView[];
}

@Injectable()
export class ConnectionsApplication {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly views: ConnectionViewService,
        private readonly accounts: FinancialAccountService
    ) {}

    public async overview(): Promise<ConnectionsOverview> {
        return {
            credentials: UNCONFIGURED_CREDENTIALS,
            connections: await this.views.listViews()
        };
    }

    public async disconnect(id: string, purgeTransactions: boolean): Promise<void> {
        await this.erase(id, purgeTransactions);
    }

    @UsingTransaction()
    private async erase(id: string, purgeTransactions: boolean): Promise<void> {
        const disconnection: Disconnection = await this.connections.disconnect(id);
        if (purgeTransactions) {
            await this.accounts.removeProviderAccounts(disconnection.accountIds);
        }
    }
}

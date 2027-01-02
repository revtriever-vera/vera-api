import { Injectable } from '@nestjs/common';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { ConnectionNotFoundError } from '../domain/bank-connections.errors';
import { BankConnection, BankConnectionAccount, ConnectionDetails, ConnectionView } from '../domain/bank-connections.types';
import { LinkedAccountSource, toConnectionView } from '../domain/connection.mapper';
import { FinancialAccountService } from '../../transactions/services/financial-account.service';
import { InstitutionLogoService } from '../../transactions/services/institution-logo.service';

@Injectable()
export class ConnectionViewService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly accounts: FinancialAccountService,
        private readonly logos: InstitutionLogoService
    ) {}

    public async listViews(): Promise<ConnectionView[]> {
        return this.render(await this.connections.listDetails());
    }

    public async viewsOf(connections: readonly BankConnection[]): Promise<ConnectionView[]> {
        return this.render(await this.connections.detailsOf(connections));
    }

    public async viewOf(connection: BankConnection): Promise<ConnectionView> {
        const [view] = await this.viewsOf([connection]);
        if (view === undefined) {
            throw new ConnectionNotFoundError(connection.id);
        }
        return view;
    }

    private async render(details: readonly ConnectionDetails[]): Promise<ConnectionView[]> {
        const accountIds: string[] = [
            ...new Set<string>(
                details.flatMap((entry: ConnectionDetails): string[] =>
                    entry.links.map((link: BankConnectionAccount): string => link.accountId)
                )
            )
        ];
        const accounts: Map<string, LinkedAccountSource> = new Map<string, LinkedAccountSource>(
            (await this.accounts.findByIds(accountIds)).map((account: LinkedAccountSource): [string, LinkedAccountSource] => [
                account.id,
                account
            ])
        );
        return details.map((entry: ConnectionDetails): ConnectionView =>
            toConnectionView(entry, accounts, this.logos.pathFor(entry.connection.institutionLogoUrl, entry.connection.connectorName))
        );
    }
}

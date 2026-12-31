import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { FinancialAccountService } from '../../transactions/services/financial-account.service';
import { BankConnectionDomain, Disconnection } from '../domain/bank-connection.domain';
import {
    BankConnection,
    BankPendingItemDeletion,
    ConnectionAuthorizationResult,
    ConnectionView,
    CredentialsView,
    InstitutionsList,
    PENDING_DELETION_REASONS,
    STATUS_REASONS
} from '../domain/bank-connections.types';
import { UNCONFIGURED_CREDENTIALS } from '../domain/connection.mapper';
import { ConnectionAuthorizationService, StartedAuthorization } from '../services/connection-authorization.service';
import { AuthorizationCheckDirective, ConnectionCheckService } from '../services/connection-check.service';
import { ConnectionViewService } from '../services/connection-view.service';
import { MalvoInstitutionsService } from '../services/malvo-institutions.service';
import { ItemDeletionDirective, MalvoItemDeletionService } from '../services/malvo-item-deletion.service';

export type { AuthorizationCheckDirective, ItemDeletionDirective };

interface DisconnectedTarget {
    readonly requestedAt: Date | null;
    readonly pending: BankPendingItemDeletion | null;
}

export interface ConnectionsOverview {
    readonly credentials: CredentialsView;
    readonly connections: ConnectionView[];
}

export interface ConnectionCheckResult {
    readonly connection: ConnectionView;
}

@Injectable()
export class ConnectionsApplication {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly views: ConnectionViewService,
        private readonly accounts: FinancialAccountService,
        private readonly institutions: MalvoInstitutionsService,
        private readonly authorization: ConnectionAuthorizationService,
        private readonly checker: ConnectionCheckService,
        private readonly itemDeletion: MalvoItemDeletionService
    ) {}

    public async overview(): Promise<ConnectionsOverview> {
        return {
            credentials: UNCONFIGURED_CREDENTIALS,
            connections: await this.views.listViews()
        };
    }

    public async listInstitutions(): Promise<InstitutionsList> {
        return this.institutions.list();
    }

    public async start(connectorId: number, cpf: string): Promise<ConnectionAuthorizationResult> {
        const started: StartedAuthorization = await this.authorization.start(connectorId, cpf);
        return {
            connection: await this.views.viewOf(started.connection),
            authorizationUrl: started.authorizationUrl
        };
    }

    public async reauthorize(id: string): Promise<ConnectionAuthorizationResult> {
        const renewed: StartedAuthorization = await this.authorization.reauthorize(id);
        return {
            connection: await this.views.viewOf(renewed.connection),
            authorizationUrl: renewed.authorizationUrl
        };
    }

    public async check(id: string): Promise<ConnectionCheckResult> {
        const connection: BankConnection = await this.checker.checkOne(id);
        return { connection: await this.views.viewOf(connection) };
    }

    public async disconnect(id: string, purgeTransactions: boolean): Promise<void> {
        const disconnected: DisconnectedTarget = await this.erase(id, purgeTransactions);
        await this.checker.cancelChecks(id, disconnected.requestedAt);
        if (disconnected.pending !== null) {
            await this.itemDeletion.executeOrEnqueue(disconnected.pending);
        }
    }

    public async handleScheduledCheck(payload: unknown, lastAttempt: boolean = false): Promise<AuthorizationCheckDirective> {
        return this.checker.handleScheduled(payload, lastAttempt);
    }

    public async handlePendingDeletion(payload: unknown, lastAttempt: boolean = false): Promise<ItemDeletionDirective> {
        return this.itemDeletion.handlePendingJob(payload, lastAttempt);
    }

    public async resumePendingDeletions(): Promise<number> {
        return this.itemDeletion.resumePending();
    }

    @UsingTransaction()
    private async erase(id: string, purgeTransactions: boolean): Promise<DisconnectedTarget> {
        const disconnection: Disconnection = await this.connections.disconnect(id);
        if (purgeTransactions) {
            await this.accounts.removeProviderAccounts(disconnection.accountIds);
        }
        const removed: BankConnection | undefined = disconnection.connections[0];
        const pending: BankPendingItemDeletion | null = await this.recordDisconnectionPending(removed);
        return { requestedAt: removed?.authorizationRequestedAt ?? null, pending };
    }

    private async recordDisconnectionPending(removed: BankConnection | undefined): Promise<BankPendingItemDeletion | null> {
        if (removed === undefined || removed.externalItemId === null || removed.statusReason === STATUS_REASONS.itemOwnerMismatch) {
            return null;
        }
        return this.itemDeletion.recordPending({
            connectionId: removed.id,
            externalItemId: removed.externalItemId,
            reason: PENDING_DELETION_REASONS.disconnected,
            expectedAuthorizationRequestedAt: null
        });
    }
}

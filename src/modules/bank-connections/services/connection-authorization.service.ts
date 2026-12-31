import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';
import { BankConnectionDomain, PreparedAwaitingConnection } from '../domain/bank-connection.domain';
import {
    ConnectionCreationInProgressError,
    InstitutionNotFoundError,
    InstitutionUnavailableError,
    ItemNotFoundError,
    ProviderUnavailableError
} from '../domain/bank-connections.errors';
import { BankConnection, CONNECTION_STATUSES } from '../domain/bank-connections.types';
import { TaxpayerCpf } from '../domain/cpf';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoRequestRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoConnector, MalvoItem, MalvoItemWithAuthorization } from '../ports/malvo-client.port';
import { AuthorizationCheckPublisherService } from './authorization-check-publisher.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';
import { MalvoAvailabilityService } from './malvo-availability.service';
import { MalvoInstitutionsService } from './malvo-institutions.service';

export interface StartedAuthorization {
    readonly connection: BankConnection;
    readonly authorizationUrl: string | null;
}

@Injectable()
export class ConnectionAuthorizationService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly institutions: MalvoInstitutionsService,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly availability: MalvoAvailabilityService,
        private readonly client: MalvoClientPort,
        private readonly checkPublisher: AuthorizationCheckPublisherService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async start(connectorId: number, rawCpf: string): Promise<StartedAuthorization> {
        this.availability.assertEnabled();
        const cpf: TaxpayerCpf = TaxpayerCpf.parse(rawCpf);
        const connector: MalvoConnector = await this.institutions.requireAvailable(connectorId);
        const prepared: PreparedAwaitingConnection = await this.connections.prepareAwaiting({
            id: IdUtil.newId(),
            connectorId: connector.id,
            connectorName: connector.name,
            institutionLogoUrl: connector.institutionLogoUrl
        });
        if (prepared.replaced !== null) {
            await this.closeReplaced(prepared.replaced);
        }
        return this.createOnProvider(prepared.connection, connector.id, cpf);
    }

    public async reauthorize(connectionId: string): Promise<StartedAuthorization> {
        this.availability.assertEnabled();
        const connection: BankConnection = await this.connections.require(connectionId);
        const externalItemId: string = await this.requireReauthorizableItemId(connection);
        const renewed: MalvoItemWithAuthorization = await this.requestReauthorization(connection, externalItemId);
        if (renewed.item.id !== externalItemId || renewed.item.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id);
            this.logs.syncItemOwnerMismatch(connection.id);
            throw new ProviderUnavailableError();
        }
        const updated: BankConnection = (await this.connections.markReauthorizing(connection.id, renewed.item, connection)) ?? connection;
        await this.checkPublisher.schedule(updated.id, updated.companyId);
        this.logs.connectionReauthorized(updated.id, renewed.authorizationUrl !== null);
        return { connection: updated, authorizationUrl: renewed.authorizationUrl };
    }

    private async closeReplaced(replaced: BankConnection): Promise<void> {
        await this.checkPublisher.cancel(replaced.id);
        const externalItemId: string | null = replaced.externalItemId;
        if (externalItemId === null) {
            return;
        }
        try {
            await this.authenticator.withSession(async (session: MalvoSession): Promise<void> =>
                this.deleteOwnedItem(session, replaced.id, externalItemId)
            );
        } catch (error: unknown) {
            this.logs.previousItemDeleteFailed(replaced.id, error);
        }
    }

    private async deleteOwnedItem(session: MalvoSession, connectionId: string, externalItemId: string): Promise<void> {
        const item: MalvoItem | null = await this.client.getItem(session, externalItemId);
        if (item === null) {
            return;
        }
        if (item.clientUserId !== connectionId) {
            this.logs.syncItemOwnerMismatch(connectionId);
            return;
        }
        await this.client.deleteItem(session, externalItemId);
    }

    private async createOnProvider(connection: BankConnection, connectorId: number, cpf: TaxpayerCpf): Promise<StartedAuthorization> {
        const created: MalvoItemWithAuthorization = await this.requestItemCreation(connection, connectorId, cpf);
        if (created.item.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id);
            this.logs.syncItemOwnerMismatch(connection.id);
            throw new ProviderUnavailableError();
        }
        const bound: BankConnection = (await this.connections.bindItem(connection.id, created.item, connection)) ?? connection;
        await this.checkPublisher.schedule(bound.id, bound.companyId);
        this.logs.connectionStarted(bound.id, connectorId, created.authorizationUrl !== null);
        return { connection: bound, authorizationUrl: created.authorizationUrl };
    }

    private async requestItemCreation(
        connection: BankConnection,
        connectorId: number,
        cpf: TaxpayerCpf
    ): Promise<MalvoItemWithAuthorization> {
        const redirectUri: string | null = this.availability.oauthRedirectUriFor(connection.id);
        try {
            return await this.authenticator.withSession(
                async (session: MalvoSession): Promise<MalvoItemWithAuthorization> =>
                    this.client.createItem(session, { connectorId, cpf, clientUserId: connection.id, oauthRedirectUri: redirectUri })
            );
        } catch (error: unknown) {
            throw await this.handleStartError(error, connection, connectorId);
        }
    }

    private async handleStartError(error: unknown, connection: BankConnection, connectorId: number): Promise<Error> {
        if (error instanceof MalvoUnavailableError && error.reason === 'timeout') {
            await this.checkPublisher.schedule(connection.id, connection.companyId);
            this.logs.connectionStartTimedOut(connection.id, connectorId);
            return new ProviderUnavailableError();
        }
        await this.connections.discardAwaiting(connection.id);
        return this.translateStartError(error, connection.id, connectorId);
    }

    private translateStartError(error: unknown, connectionId: string, connectorId: number): Error {
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(connectionId);
            return new ProviderUnavailableError();
        }
        if (error instanceof MalvoRequestRejectedError) {
            return new InstitutionUnavailableError(connectorId);
        }
        if (error instanceof MalvoNotFoundError) {
            return new InstitutionNotFoundError(connectorId);
        }
        if (error instanceof MalvoUnavailableError) {
            return new ProviderUnavailableError(error.retryAfterSeconds ?? undefined);
        }
        return error instanceof Error ? error : new ProviderUnavailableError();
    }

    private async requireReauthorizableItemId(connection: BankConnection): Promise<string> {
        if (connection.status === CONNECTION_STATUSES.awaitingAuthorization && connection.externalItemId === null) {
            throw new ConnectionCreationInProgressError(connection.connectorId ?? 0);
        }
        if (connection.externalItemId === null || connection.status === CONNECTION_STATUSES.revoked) {
            throw new ItemNotFoundError(connection.id);
        }
        if (connection.connectorId !== null) {
            const awaiting: BankConnection | null = await this.connections.findAwaitingByConnector(connection.connectorId);
            if (awaiting !== null && awaiting.id !== connection.id) {
                throw new ConnectionCreationInProgressError(connection.connectorId);
            }
        }
        return connection.externalItemId;
    }

    private async requestReauthorization(connection: BankConnection, externalItemId: string): Promise<MalvoItemWithAuthorization> {
        try {
            return await this.authenticator.withSession(
                async (session: MalvoSession): Promise<MalvoItemWithAuthorization> =>
                    this.verifyAndRenew(session, connection, externalItemId)
            );
        } catch (error: unknown) {
            throw await this.handleReauthorizeError(error, connection);
        }
    }

    private async verifyAndRenew(
        session: MalvoSession,
        connection: BankConnection,
        externalItemId: string
    ): Promise<MalvoItemWithAuthorization> {
        const current: MalvoItem | null = await this.client.getItem(session, externalItemId);
        if (current === null) {
            await this.connections.revoke(connection.id);
            throw new ItemNotFoundError(connection.id);
        }
        if (current.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id);
            this.logs.syncItemOwnerMismatch(connection.id);
            throw new ItemNotFoundError(connection.id);
        }
        return this.client.reauthorizeItem(session, externalItemId, this.availability.oauthRedirectUriFor(connection.id));
    }

    private async handleReauthorizeError(error: unknown, connection: BankConnection): Promise<Error> {
        if (error instanceof ItemNotFoundError) {
            return error;
        }
        if (error instanceof MalvoNotFoundError) {
            await this.connections.revoke(connection.id);
            return new ItemNotFoundError(connection.id);
        }
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(connection.id);
            return new ProviderUnavailableError();
        }
        if (error instanceof MalvoRequestRejectedError) {
            return new InstitutionUnavailableError(connection.connectorId ?? 0);
        }
        if (error instanceof MalvoUnavailableError) {
            return new ProviderUnavailableError(error.retryAfterSeconds ?? undefined);
        }
        return error instanceof Error ? error : new ProviderUnavailableError();
    }
}

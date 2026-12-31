import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';
import { BankConnectionDomain, PreparedAwaitingConnection } from '../domain/bank-connection.domain';
import {
    ConnectionCreationInProgressError,
    ConnectionNotFoundError,
    InstitutionNotFoundError,
    InstitutionUnavailableError,
    ItemNotFoundError,
    ProviderUnavailableError
} from '../domain/bank-connections.errors';
import { BankConnection, CONNECTION_STATUSES, NewAwaitingConnection, ReplacingAwaiting } from '../domain/bank-connections.types';
import {
    isAuthorizationExpired,
    matchesExternalItem,
    needsReauthorization,
    nextAuthorizationRequestedAt,
    sameTimestamp
} from '../domain/connection-status';
import { TaxpayerCpf } from '../domain/cpf';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoRequestRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoConnector, MalvoCreateItemInput, MalvoItem, MalvoItemWithAuthorization } from '../ports/malvo-client.port';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { ConnectionCheckService } from './connection-check.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';
import { MalvoAvailabilityService } from './malvo-availability.service';
import { MalvoInstitutionsService } from './malvo-institutions.service';

export interface StartedAuthorization {
    readonly connection: BankConnection;
    readonly authorizationUrl: string | null;
}

type DeleteOwnedResult = 'deleted' | 'owner_mismatch';

const HTTP_TOO_MANY_REQUESTS: number = 429;

function newAwaitingInput(connector: MalvoConnector, authorizationRequestedAt: Date): NewAwaitingConnection {
    return {
        id: IdUtil.newId(),
        connectorId: connector.id,
        connectorName: connector.name,
        institutionLogoUrl: connector.institutionLogoUrl,
        authorizationRequestedAt
    };
}

function isCertainCreationRejection(error: unknown): boolean {
    if (error instanceof MalvoRequestRejectedError || error instanceof MalvoAuthRejectedError || error instanceof MalvoNotFoundError) {
        return true;
    }
    return error instanceof MalvoUnavailableError && (error.reason === 'rate_limited' || error.httpStatus === HTTP_TOO_MANY_REQUESTS);
}

function uncertainReasonOf(error: unknown): string {
    return error instanceof MalvoUnavailableError ? error.reason : 'unexpected';
}

function shouldSkipReauthorization(loaded: BankConnection, settled: BankConnection): boolean {
    if (loaded.status === CONNECTION_STATUSES.awaitingAuthorization && settled.status === CONNECTION_STATUSES.active) {
        return true;
    }
    return !needsReauthorization(settled);
}

@Injectable()
export class ConnectionAuthorizationService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly institutions: MalvoInstitutionsService,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly availability: MalvoAvailabilityService,
        private readonly client: MalvoClientPort,
        private readonly checker: ConnectionCheckService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async start(connectorId: number, rawCpf: string): Promise<StartedAuthorization> {
        this.availability.assertEnabled();
        const cpf: TaxpayerCpf = TaxpayerCpf.parse(rawCpf);
        const connector: MalvoConnector = await this.institutions.requireAvailable(connectorId);
        const replacing: ReplacingAwaiting | null = await this.prepareExistingAwaiting(connector.id);
        const requestedAt: Date = new Date();
        const prepared: PreparedAwaitingConnection = await this.connections.prepareAwaiting(
            newAwaitingInput(connector, requestedAt),
            replacing
        );
        await this.checker.scheduleChecks(prepared.connection.id, prepared.connection.companyId, requestedAt);
        return this.createOnProvider(prepared.connection, connector.id, cpf);
    }

    public async reauthorize(connectionId: string): Promise<StartedAuthorization> {
        this.availability.assertEnabled();
        const loaded: BankConnection = await this.connections.require(connectionId);
        const connection: BankConnection = isAuthorizationExpired(loaded) ? await this.checker.checkOne(loaded.id) : loaded;
        const externalItemId: string = this.requireReauthorizableItemId(connection);
        if (shouldSkipReauthorization(loaded, connection)) {
            return { connection, authorizationUrl: null };
        }
        await this.assertNoOtherActiveAwaiting(connection);
        const renewed: MalvoItemWithAuthorization = await this.requestReauthorization(connection, externalItemId);
        if (renewed.item.id !== externalItemId || renewed.item.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id, connection.authorizationRequestedAt);
            this.logs.syncItemOwnerMismatch(connection.id);
            throw new ProviderUnavailableError();
        }
        return this.commitReauthorization(connection, renewed);
    }

    private async prepareExistingAwaiting(connectorId: number): Promise<ReplacingAwaiting | null> {
        const existing: BankConnection | null = await this.connections.findAwaitingByConnector(connectorId);
        if (existing === null) {
            return null;
        }
        if (isAuthorizationExpired(existing)) {
            await this.settleExpiredAwaiting(existing.id, connectorId);
            return null;
        }
        if (existing.externalItemId === null || (await this.connections.hasHistory(existing))) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        return this.reserveAndDeletePrevious(existing, existing.externalItemId, connectorId);
    }

    private async settleExpiredAwaiting(connectionId: string, connectorId: number): Promise<void> {
        const settled: BankConnection = await this.checker.checkOne(connectionId);
        if (settled.status === CONNECTION_STATUSES.active) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
    }

    private async reserveAndDeletePrevious(
        existing: BankConnection,
        externalItemId: string,
        connectorId: number
    ): Promise<ReplacingAwaiting> {
        const reservedVersion: Date = nextAuthorizationRequestedAt(existing.authorizationRequestedAt);
        const reserved: BankConnection | null = await this.connections.reserveAwaiting(
            existing.id,
            existing.authorizationRequestedAt,
            reservedVersion
        );
        if (reserved === null) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        await this.checker.cancelChecks(existing.id, existing.authorizationRequestedAt);
        await this.deleteReservedPreviousItem(reserved, externalItemId, reservedVersion);
        return { id: reserved.id, version: reserved.authorizationRequestedAt };
    }

    private async deleteReservedPreviousItem(reserved: BankConnection, externalItemId: string, reservedVersion: Date): Promise<void> {
        let result: DeleteOwnedResult;
        try {
            result = await this.authenticator.withSession(async (session: MalvoSession): Promise<DeleteOwnedResult> =>
                this.deleteOwnedItem(session, reserved.id, externalItemId)
            );
        } catch (error: unknown) {
            await this.checker.scheduleChecks(reserved.id, reserved.companyId, reservedVersion);
            this.logs.previousItemDeleteFailed(reserved.id, error);
            throw this.translateDeleteError(error, reserved.id);
        }
        if (result === 'owner_mismatch') {
            await this.connections.revokeOwnerMismatchIfAwaiting(reserved.id, reservedVersion);
            throw new ProviderUnavailableError();
        }
    }

    private async deleteOwnedItem(session: MalvoSession, connectionId: string, externalItemId: string): Promise<DeleteOwnedResult> {
        const item: MalvoItem | null = await this.client.getItem(session, externalItemId);
        if (item === null) {
            return 'deleted';
        }
        if (item.clientUserId !== connectionId) {
            this.logs.syncItemOwnerMismatch(connectionId);
            return 'owner_mismatch';
        }
        await this.deleteItemIgnoringNotFound(session, externalItemId);
        return 'deleted';
    }

    private async deleteItemIgnoringNotFound(session: MalvoSession, externalItemId: string): Promise<void> {
        try {
            await this.client.deleteItem(session, externalItemId);
        } catch (error: unknown) {
            if (error instanceof MalvoNotFoundError) {
                return;
            }
            throw error;
        }
    }

    private translateDeleteError(error: unknown, connectionId: string): Error {
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(connectionId);
            return new ProviderUnavailableError();
        }
        if (error instanceof MalvoUnavailableError) {
            return new ProviderUnavailableError(error.retryAfterSeconds ?? undefined);
        }
        return new ProviderUnavailableError();
    }

    private async createOnProvider(connection: BankConnection, connectorId: number, cpf: TaxpayerCpf): Promise<StartedAuthorization> {
        const created: MalvoItemWithAuthorization = await this.requestItemCreation(connection, connectorId, cpf);
        if (created.item.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id, connection.authorizationRequestedAt);
            await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
            this.logs.syncItemOwnerMismatch(connection.id);
            throw new ProviderUnavailableError();
        }
        const bound: BankConnection = await this.resolveBoundConnection(connection, created, connectorId);
        this.logs.connectionStarted(bound.id, connectorId, created.authorizationUrl !== null);
        return { connection: bound, authorizationUrl: created.authorizationUrl };
    }

    private async resolveBoundConnection(
        connection: BankConnection,
        created: MalvoItemWithAuthorization,
        connectorId: number
    ): Promise<BankConnection> {
        const bound: BankConnection | null = await this.connections.bindItem(connection.id, created.item, connection);
        if (bound !== null) {
            return bound;
        }
        const latest: BankConnection | null = await this.connections.find(connection.id);
        if (!matchesExternalItem(latest, created.item.id)) {
            await this.cleanupOrphanedItem(connection, created.item);
            throw new ConnectionNotFoundError(connection.id);
        }
        if (!sameTimestamp(latest.authorizationRequestedAt, connection.authorizationRequestedAt)) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        return latest;
    }

    private async cleanupOrphanedItem(connection: BankConnection, item: MalvoItem): Promise<void> {
        await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
        try {
            await this.authenticator.withSession(async (session: MalvoSession): Promise<DeleteOwnedResult> =>
                this.deleteOwnedItem(session, connection.id, item.id)
            );
        } catch (error: unknown) {
            this.logs.previousItemDeleteFailed(connection.id, error);
        }
    }

    private async requestItemCreation(
        connection: BankConnection,
        connectorId: number,
        cpf: TaxpayerCpf
    ): Promise<MalvoItemWithAuthorization> {
        const redirectUri: string | null = this.availability.oauthRedirectUriFor(connection.id);
        const webhookUrl: string | null = this.availability.webhookUrl();
        const state: { uncertain: boolean } = { uncertain: false };
        const input: MalvoCreateItemInput = {
            connectorId,
            cpf,
            clientUserId: connection.id,
            oauthRedirectUri: redirectUri,
            webhookUrl
        };
        try {
            return await this.authenticator.withSession(async (session: MalvoSession): Promise<MalvoItemWithAuthorization> =>
                this.attemptCreateItem(session, input, state)
            );
        } catch (error: unknown) {
            throw await this.handleStartError(error, connection, connectorId, state.uncertain);
        }
    }

    private async attemptCreateItem(
        session: MalvoSession,
        input: MalvoCreateItemInput,
        state: { uncertain: boolean }
    ): Promise<MalvoItemWithAuthorization> {
        state.uncertain = true;
        try {
            return await this.client.createItem(session, input);
        } catch (error: unknown) {
            if (isCertainCreationRejection(error)) {
                state.uncertain = false;
            }
            throw error;
        }
    }

    private async handleStartError(error: unknown, connection: BankConnection, connectorId: number, uncertain: boolean): Promise<Error> {
        if (uncertain) {
            this.logs.connectionStartUncertain(connection.id, connectorId, uncertainReasonOf(error));
            return this.translateStartError(error, connection.id, connectorId);
        }
        await this.connections.discardAwaiting(connection.id, connection.authorizationRequestedAt);
        await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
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

    private requireReauthorizableItemId(connection: BankConnection): string {
        if (connection.status === CONNECTION_STATUSES.awaitingAuthorization && connection.externalItemId === null) {
            throw new ConnectionCreationInProgressError(connection.connectorId ?? 0);
        }
        if (connection.externalItemId === null || connection.status === CONNECTION_STATUSES.revoked) {
            throw new ItemNotFoundError(connection.id);
        }
        return connection.externalItemId;
    }

    private async assertNoOtherActiveAwaiting(connection: BankConnection): Promise<void> {
        if (connection.connectorId === null) {
            return;
        }
        const awaiting: BankConnection | null = await this.connections.findAwaitingByConnector(connection.connectorId);
        if (awaiting === null || awaiting.id === connection.id) {
            return;
        }
        if (isAuthorizationExpired(awaiting)) {
            await this.settleExpiredAwaiting(awaiting.id, connection.connectorId);
            return;
        }
        throw new ConnectionCreationInProgressError(connection.connectorId);
    }

    private async commitReauthorization(connection: BankConnection, renewed: MalvoItemWithAuthorization): Promise<StartedAuthorization> {
        const requestedAt: Date = nextAuthorizationRequestedAt(connection.authorizationRequestedAt);
        const updated: BankConnection | null = await this.connections.markReauthorizing(
            connection.id,
            renewed.item,
            connection,
            requestedAt
        );
        if (updated === null) {
            throw await this.reauthorizeConflictOf(connection);
        }
        await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
        await this.checker.scheduleChecks(updated.id, updated.companyId, requestedAt);
        this.logs.connectionReauthorized(updated.id, renewed.authorizationUrl !== null);
        return { connection: updated, authorizationUrl: renewed.authorizationUrl };
    }

    private async reauthorizeConflictOf(connection: BankConnection): Promise<Error> {
        const existing: BankConnection | null = await this.connections.find(connection.id);
        if (existing === null) {
            return new ConnectionNotFoundError(connection.id);
        }
        return new ConnectionCreationInProgressError(connection.connectorId ?? 0);
    }

    private async requestReauthorization(connection: BankConnection, externalItemId: string): Promise<MalvoItemWithAuthorization> {
        try {
            return await this.authenticator.withSession(async (session: MalvoSession): Promise<MalvoItemWithAuthorization> =>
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
            await this.connections.revoke(connection.id, connection.authorizationRequestedAt);
            throw new ItemNotFoundError(connection.id);
        }
        if (current.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id, connection.authorizationRequestedAt);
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
            await this.connections.revoke(connection.id, connection.authorizationRequestedAt);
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

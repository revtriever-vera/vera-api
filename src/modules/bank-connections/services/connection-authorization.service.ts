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
import { BankConnection, CONNECTION_STATUSES, NewAwaitingConnection } from '../domain/bank-connections.types';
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
import { BankConnectionLockService, LockOutcome } from './bank-connection-lock.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { ConnectionCheckService } from './connection-check.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';
import { MalvoInstitutionsService } from './malvo-institutions.service';

export interface StartedAuthorization {
    readonly connection: BankConnection;
    readonly authorizationUrl: string | null;
}

type DeleteOwnedResult = 'deleted' | 'owner_mismatch';

const HTTP_TOO_MANY_REQUESTS: number = 429;

function newAwaitingInput(id: string, connector: MalvoConnector, authorizationRequestedAt: Date): NewAwaitingConnection {
    return {
        id,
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

function shouldSkipReauthorization(loaded: BankConnection, settled: BankConnection): boolean {
    return (
        (loaded.status === CONNECTION_STATUSES.awaitingAuthorization && settled.status === CONNECTION_STATUSES.active) ||
        !needsReauthorization(settled)
    );
}

function canSkipReplacement(target: BankConnection, overdue: boolean): boolean {
    return target.status === CONNECTION_STATUSES.revoked || (overdue && target.externalItemId === null);
}

function unwrapLock<T>(outcome: LockOutcome<T>, connectorId: number): T {
    if (!outcome.acquired) {
        throw new ConnectionCreationInProgressError(connectorId);
    }
    return outcome.value;
}

@Injectable()
export class ConnectionAuthorizationService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly institutions: MalvoInstitutionsService,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly client: MalvoClientPort,
        private readonly checker: ConnectionCheckService,
        private readonly locks: BankConnectionLockService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async start(connectorId: number, rawCpf: string): Promise<StartedAuthorization> {
        this.authenticator.assertEnabled();
        const cpf: TaxpayerCpf = TaxpayerCpf.parse(rawCpf);
        const connector: MalvoConnector = await this.institutions.requireAvailable(connectorId);
        return unwrapLock(
            await this.locks.runForConnector(connector.id, async (): Promise<StartedAuthorization> =>
                this.startLockedForConnector(connector, cpf)
            ),
            connector.id
        );
    }

    public async reauthorize(connectionId: string): Promise<StartedAuthorization> {
        this.authenticator.assertEnabled();
        const initial: BankConnection = await this.connections.require(connectionId);
        const run: () => Promise<StartedAuthorization> = async (): Promise<StartedAuthorization> =>
            unwrapLock(
                await this.locks.runForConnection(connectionId, async (): Promise<StartedAuthorization> =>
                    this.reauthorizeLocked(connectionId)
                ),
                initial.connectorId ?? 0
            );
        if (initial.connectorId === null) {
            return run();
        }
        return unwrapLock(await this.locks.runForConnector(initial.connectorId, run), initial.connectorId);
    }

    private async startLockedForConnector(connector: MalvoConnector, cpf: TaxpayerCpf): Promise<StartedAuthorization> {
        const connectionId: string = IdUtil.newId();
        return unwrapLock(
            await this.locks.runForConnection(connectionId, async (): Promise<StartedAuthorization> => {
                const existing: BankConnection | null = await this.connections.findAwaitingByConnector(connector.id);
                const prepared: BankConnection =
                    existing === null
                        ? await this.prepareFresh(connectionId, connector, null)
                        : await this.replaceLockedExisting(existing.id, connectionId, connector);
                return this.createOnProvider(prepared, connector.id, cpf);
            }),
            connector.id
        );
    }

    private async replaceLockedExisting(existingId: string, connectionId: string, connector: MalvoConnector): Promise<BankConnection> {
        return unwrapLock(
            await this.locks.runForConnection(existingId, async (): Promise<BankConnection> => {
                const current: BankConnection | null = await this.connections.find(existingId);
                const replacing: BankConnection | null =
                    current === null ? null : await this.resolveExistingAwaiting(current, connector.id);
                return this.prepareFresh(connectionId, connector, replacing);
            }),
            connector.id
        );
    }

    private async prepareFresh(id: string, connector: MalvoConnector, replacing: BankConnection | null): Promise<BankConnection> {
        const requestedAt: Date = new Date();
        const prepared: PreparedAwaitingConnection = await this.connections.prepareAwaiting(
            newAwaitingInput(id, connector, requestedAt),
            replacing
        );
        if (prepared.replaced !== null) {
            await this.checker.cancelChecks(prepared.replaced.id, prepared.replaced.authorizationRequestedAt);
        }
        await this.checker.scheduleChecks(prepared.connection.id, prepared.connection.companyId, requestedAt);
        return prepared.connection;
    }

    private async resolveExistingAwaiting(current: BankConnection, connectorId: number): Promise<BankConnection | null> {
        if (current.status === CONNECTION_STATUSES.active) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        if (current.status !== CONNECTION_STATUSES.awaitingAuthorization) {
            return null;
        }
        const overdue: boolean = isAuthorizationExpired(current);
        const target: BankConnection = overdue ? await this.checker.checkLocked(current) : current;
        if (target.status === CONNECTION_STATUSES.active) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        if (canSkipReplacement(target, overdue)) {
            return null;
        }
        if (target.externalItemId === null || (await this.connections.hasHistory(target))) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        await this.deletePreviousItem(target, target.externalItemId);
        return target;
    }

    private async deletePreviousItem(target: BankConnection, externalItemId: string): Promise<void> {
        let result: DeleteOwnedResult;
        try {
            result = await this.authenticator.withSession(async (session: MalvoSession): Promise<DeleteOwnedResult> =>
                this.deleteOwnedItem(session, target.id, externalItemId)
            );
        } catch (error: unknown) {
            this.logs.previousItemDeleteFailed(target.id, error);
            if (error instanceof MalvoAuthRejectedError) {
                this.logs.providerAuthFailed(target.id);
            }
            throw new ProviderUnavailableError(error instanceof MalvoUnavailableError ? (error.retryAfterSeconds ?? undefined) : undefined);
        }
        if (result === 'owner_mismatch') {
            await this.rejectOwnerMismatch(target, true, false);
        }
    }

    private async rejectOwnerMismatch(connection: BankConnection, cancelChecks: boolean, logMismatch: boolean): Promise<never> {
        await this.connections.revokeOwnerMismatch(connection.id, connection.authorizationRequestedAt);
        if (cancelChecks) {
            await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
        }
        if (logMismatch) {
            this.logs.syncItemOwnerMismatch(connection.id);
        }
        throw new ProviderUnavailableError();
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
        try {
            await this.client.deleteItem(session, externalItemId);
        } catch (error: unknown) {
            if (!(error instanceof MalvoNotFoundError)) {
                throw error;
            }
        }
        return 'deleted';
    }

    private async createOnProvider(connection: BankConnection, connectorId: number, cpf: TaxpayerCpf): Promise<StartedAuthorization> {
        const created: MalvoItemWithAuthorization = await this.requestItemCreation(connection, connectorId, cpf);
        if (created.item.clientUserId !== connection.id) {
            await this.rejectOwnerMismatch(connection, true, true);
        }
        const bound: BankConnection | null = await this.connections.bindItem(connection.id, created.item, connection);
        const resolved: BankConnection = bound ?? (await this.cleanupOrphanedItem(connection, created.item, connectorId));
        this.logs.connectionStarted(resolved.id, connectorId, created.authorizationUrl !== null);
        return { connection: resolved, authorizationUrl: created.authorizationUrl };
    }

    private async cleanupOrphanedItem(connection: BankConnection, item: MalvoItem, connectorId: number): Promise<BankConnection> {
        const latest: BankConnection | null = await this.connections.find(connection.id);
        if (matchesExternalItem(latest, item.id)) {
            if (!sameTimestamp(latest.authorizationRequestedAt, connection.authorizationRequestedAt)) {
                throw new ConnectionCreationInProgressError(connectorId);
            }
            return latest;
        }
        await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
        try {
            await this.authenticator.withSession(async (session: MalvoSession): Promise<DeleteOwnedResult> =>
                this.deleteOwnedItem(session, connection.id, item.id)
            );
        } catch (error: unknown) {
            this.logs.previousItemDeleteFailed(connection.id, error);
        }
        throw new ConnectionNotFoundError(connection.id);
    }

    private async requestItemCreation(
        connection: BankConnection,
        connectorId: number,
        cpf: TaxpayerCpf
    ): Promise<MalvoItemWithAuthorization> {
        const state: { uncertain: boolean } = { uncertain: false };
        const input: MalvoCreateItemInput = {
            connectorId,
            cpf,
            clientUserId: connection.id,
            oauthRedirectUri: this.authenticator.oauthRedirectUriFor(connection.id),
            webhookUrl: this.authenticator.webhookUrl()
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
            state.uncertain = !isCertainCreationRejection(error);
            throw error;
        }
    }

    private async handleStartError(error: unknown, connection: BankConnection, connectorId: number, uncertain: boolean): Promise<Error> {
        if (uncertain) {
            this.logs.connectionStartUncertain(
                connection.id,
                connectorId,
                error instanceof MalvoUnavailableError ? error.reason : 'unexpected'
            );
            return this.translateProviderError(error, connection.id, connectorId);
        }
        await this.connections.discardAwaiting(connection.id, connection.authorizationRequestedAt);
        await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
        return this.translateProviderError(error, connection.id, connectorId);
    }

    private translateProviderError(error: unknown, connectionId: string, connectorId: number): Error {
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

    private async reauthorizeLocked(connectionId: string): Promise<StartedAuthorization> {
        const loaded: BankConnection = await this.connections.require(connectionId);
        const connection: BankConnection = isAuthorizationExpired(loaded) ? await this.checker.checkLocked(loaded) : loaded;
        const externalItemId: string = this.requireReauthorizableItemId(connection);
        if (shouldSkipReauthorization(loaded, connection)) {
            if (loaded.status === CONNECTION_STATUSES.active) {
                await this.checker.ensureInitialSync(connection, connection.authorizationRequestedAt);
            }
            return { connection, authorizationUrl: null };
        }
        await this.assertNoOtherActiveAwaiting(connection);
        const renewed: MalvoItemWithAuthorization = await this.requestReauthorization(connection, externalItemId);
        if (renewed.item.id !== externalItemId || renewed.item.clientUserId !== connection.id) {
            await this.rejectOwnerMismatch(connection, false, true);
        }
        return this.commitReauthorization(connection, renewed);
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
        if (!isAuthorizationExpired(awaiting)) {
            throw new ConnectionCreationInProgressError(connection.connectorId);
        }
        const settled: BankConnection = await this.checker.checkOne(awaiting.id);
        if (settled.status === CONNECTION_STATUSES.active || settled.status === CONNECTION_STATUSES.awaitingAuthorization) {
            throw new ConnectionCreationInProgressError(connection.connectorId);
        }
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
        if (existing.status === CONNECTION_STATUSES.revoked) {
            return new ItemNotFoundError(connection.id);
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
        return this.client.reauthorizeItem(session, externalItemId, this.authenticator.oauthRedirectUriFor(connection.id));
    }

    private async handleReauthorizeError(error: unknown, connection: BankConnection): Promise<Error> {
        if (error instanceof ItemNotFoundError) {
            return error;
        }
        if (error instanceof MalvoNotFoundError) {
            await this.connections.revoke(connection.id, connection.authorizationRequestedAt);
            return new ItemNotFoundError(connection.id);
        }
        return this.translateProviderError(error, connection.id, connection.connectorId ?? 0);
    }
}

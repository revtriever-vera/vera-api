import {
    MalvoAuthRejectedError,
    MalvoNotFoundError,
    MalvoRequestRejectedError,
    MalvoUnavailableError
} from '../ports/malvo-client.errors';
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
import { BankConnectionsLogService, ProviderEndpoint } from '../services/bank-connections-log.service';
import { BankConnectionsMetricsService } from '../services/bank-connections-metrics.service';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

const HTTP_OK: number = 200;
const HTTP_UNAUTHORIZED: number = 401;
const HTTP_NOT_FOUND: number = 404;

interface CallOutcome {
    readonly status: number | null;
    readonly reason: string | null;
    readonly retryAfterSeconds: number | null;
}

function outcomeOf(error: unknown): CallOutcome {
    if (error instanceof MalvoAuthRejectedError) {
        return { status: HTTP_UNAUTHORIZED, reason: 'auth_rejected', retryAfterSeconds: null };
    }
    if (error instanceof MalvoNotFoundError) {
        return { status: HTTP_NOT_FOUND, reason: 'not_found', retryAfterSeconds: null };
    }
    if (error instanceof MalvoRequestRejectedError) {
        return { status: error.httpStatus, reason: 'request_rejected', retryAfterSeconds: null };
    }
    if (error instanceof MalvoUnavailableError) {
        return { status: error.httpStatus, reason: error.reason, retryAfterSeconds: error.retryAfterSeconds };
    }
    return { status: null, reason: 'unexpected', retryAfterSeconds: null };
}

export class ObservedMalvoClient extends MalvoClientPort {
    public constructor(
        private readonly inner: MalvoClientPort,
        private readonly logs: BankConnectionsLogService,
        private readonly metrics: BankConnectionsMetricsService
    ) {
        super();
    }

    public async authenticate(credentials: MalvoCredentialsPlain): Promise<MalvoSession> {
        return this.track('auth', async () => this.inner.authenticate(credentials));
    }

    public async listConnectors(session: MalvoSession, query: MalvoConnectorsQuery): Promise<readonly MalvoConnector[]> {
        return this.track('connectors', async () => this.inner.listConnectors(session, query));
    }

    public async createItem(session: MalvoSession, input: MalvoCreateItemInput): Promise<MalvoItemWithAuthorization> {
        return this.track('item_create', async () => this.inner.createItem(session, input));
    }

    public async reauthorizeItem(
        session: MalvoSession,
        itemId: string,
        oauthRedirectUri: string | null
    ): Promise<MalvoItemWithAuthorization> {
        return this.track('item_reauthorize', async () => this.inner.reauthorizeItem(session, itemId, oauthRedirectUri));
    }

    public async deleteItem(session: MalvoSession, itemId: string): Promise<void> {
        return this.track('item_delete', async () => this.inner.deleteItem(session, itemId));
    }

    public async getItem(session: MalvoSession, itemId: string): Promise<MalvoItem | null> {
        return this.track('item', async () => this.inner.getItem(session, itemId));
    }

    public async listAccounts(session: MalvoSession, itemId: string): Promise<readonly MalvoAccount[]> {
        return this.track('accounts', async () => this.inner.listAccounts(session, itemId));
    }

    public async listTransactions(session: MalvoSession, query: MalvoTransactionQuery): Promise<MalvoTransactionPage> {
        return this.track('transactions', async () => this.inner.listTransactions(session, query));
    }

    private async track<T>(endpoint: ProviderEndpoint, call: () => Promise<T>): Promise<T> {
        try {
            const result: T = await call();
            this.record(endpoint, { status: result === null ? HTTP_NOT_FOUND : HTTP_OK, reason: null, retryAfterSeconds: null });
            return result;
        } catch (error: unknown) {
            this.record(endpoint, outcomeOf(error));
            throw error;
        }
    }

    private record(endpoint: ProviderEndpoint, outcome: CallOutcome): void {
        this.metrics.providerRequest(endpoint, outcome.status);
        this.logs.providerCall(endpoint, outcome.status, outcome.reason, outcome.retryAfterSeconds);
    }
}

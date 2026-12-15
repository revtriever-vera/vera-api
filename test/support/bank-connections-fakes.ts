import { ConfigType } from '@nestjs/config';
import { vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { ContextHolder } from '../../src/core/context/as-company.decorator';
import { LocalSecretSealerDriver } from '../../src/core/crypto/drivers/local-secret-sealer.driver';
import { DatabaseClient } from '../../src/core/database/database.client';
import { TransactionalContext } from '../../src/core/database/using-transaction.decorator';
import { LogService } from '../../src/core/observability/log.service';
import { MetricsService } from '../../src/core/observability/metrics.service';
import { PublishOptions, QueuePublisherPort } from '../../src/core/queue/queue.types';
import { QueueName } from '../../src/shared/constants/queues.constants';
import { ConnectionsApplication } from '../../src/modules/bank-connections/application/connections.application';
import { CredentialsApplication } from '../../src/modules/bank-connections/application/credentials.application';
import { PluggyConnectApplication } from '../../src/modules/bank-connections/application/pluggy-connect.application';
import { bankConnectionsConfig } from '../../src/modules/bank-connections/config/bank-connections.config';
import { BankConnectionDomain } from '../../src/modules/bank-connections/domain/bank-connection.domain';
import {
    BankConnection,
    BankConnectionAccount,
    BankSyncRun,
    ConnectionDraft,
    ConnectionIdentity,
    PluggyCredential
} from '../../src/modules/bank-connections/domain/bank-connections.types';
import { PluggyCredentialsDomain } from '../../src/modules/bank-connections/domain/pluggy-credentials.domain';
import { MockPluggyClientDriver } from '../../src/modules/bank-connections/drivers/mock-pluggy-client.driver';
import { ObservedPluggyClient } from '../../src/modules/bank-connections/drivers/observed-pluggy-client';
import { PluggyClientPort } from '../../src/modules/bank-connections/ports/pluggy-client.port';
import { BankConnectionsExporter } from '../../src/modules/bank-connections/services/bank-connections.exporter';
import { BankConnectionsLogService } from '../../src/modules/bank-connections/services/bank-connections-log.service';
import { BankConnectionsMetricsService } from '../../src/modules/bank-connections/services/bank-connections-metrics.service';
import { BankSyncPublisherService } from '../../src/modules/bank-connections/services/bank-sync-publisher.service';
import { ConnectionViewService } from '../../src/modules/bank-connections/services/connection-view.service';
import { CredentialsVaultService } from '../../src/modules/bank-connections/services/credentials-vault.service';
import { PluggyAvailabilityService } from '../../src/modules/bank-connections/services/pluggy-availability.service';
import { PluggyAuthenticatorService } from '../../src/modules/bank-connections/services/pluggy-authenticator.service';
import { PluggyCredentialsEraser } from '../../src/modules/bank-connections/services/pluggy-credentials.eraser';
import { ItemRegistrationService } from '../../src/modules/bank-connections/services/item-registration.service';
import { PluggyWebhookUrlService } from '../../src/modules/bank-connections/services/pluggy-webhook-url.service';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { InstitutionLogoService } from '../../src/modules/transactions/services/institution-logo.service';
import { SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';

export const COMPANY_ID: string = '00000000-0000-4000-8000-0000000000c1';
export const CLIENT_ID: string = '3f9a1b2c-4d5e-4f60-8a9b-c2e1d3f4a5b6';
export const SENTINEL: string = 'vera-sentinel-0f3c9d2a-77aa-4b1e-9c11-0123456789ab';
export const ITEM_NUBANK: string = '00000000-0000-4000-8000-00000000a001';
export const ITEM_ITAU: string = '00000000-0000-4000-8000-00000000a002';
export const ITEM_MISSING: string = '00000000-0000-4000-8000-00000000a404';
export const ITEM_LOGIN_ERROR: string = '00000000-0000-4000-8000-00000000a409';

let sequence: number = 0;

function nextId(_prefix: string): string {
    sequence += 1;
    return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
}

export class InMemoryCredentialsRepository {
    public rows: PluggyCredential[] = [];

    public findCurrent(): Promise<PluggyCredential | null> {
        return Promise.resolve(this.rows[0] ?? null);
    }

    public replaceCurrent(data: {
        sealed: string;
        sealerDriver: string;
        clientIdHint: string;
        verifiedWith: string;
    }): Promise<{ credential: PluggyCredential; replaced: boolean }> {
        const replaced: boolean = this.rows.length > 0;
        const credential: PluggyCredential = {
            id: nextId('credential'),
            companyId: COMPANY_ID,
            status: 'valid',
            lastVerifiedAt: new Date(),
            lastErrorCode: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null,
            ...data
        };
        this.rows = [credential];
        return Promise.resolve({ credential, replaced });
    }

    public markValid(id: string, verifiedWith: string): Promise<PluggyCredential | null> {
        return Promise.resolve(this.patch(id, { status: 'valid', verifiedWith, lastVerifiedAt: new Date(), lastErrorCode: null }));
    }

    public markInvalid(id: string, errorCode: string): Promise<PluggyCredential | null> {
        return Promise.resolve(this.patch(id, { status: 'invalid', lastErrorCode: errorCode }));
    }

    public replaceSealed(id: string, sealed: string, sealerDriver: string): Promise<PluggyCredential | null> {
        return Promise.resolve(this.patch(id, { sealed, sealerDriver }));
    }

    public eraseAll(): Promise<number> {
        const erased: number = this.rows.length;
        this.rows = [];
        return Promise.resolve(erased);
    }

    public listCompanyIdsAcrossTenants(): Promise<string[]> {
        return Promise.resolve(this.rows.map((row: PluggyCredential): string => row.companyId));
    }

    private patch(id: string, patch: Partial<PluggyCredential>): PluggyCredential | null {
        const current: PluggyCredential | undefined = this.rows.find((row: PluggyCredential): boolean => row.id === id);
        if (current === undefined) {
            return null;
        }
        const updated: PluggyCredential = { ...current, ...patch, updatedAt: new Date() };
        this.rows = this.rows.map((row: PluggyCredential): PluggyCredential => (row.id === id ? updated : row));
        return updated;
    }
}

export class InMemoryConnectionsRepository {
    public rows: BankConnection[] = [];

    public listAll(): Promise<BankConnection[]> {
        return Promise.resolve(this.active());
    }

    public findById(id: string): Promise<BankConnection | null> {
        return Promise.resolve(this.active().find((row: BankConnection): boolean => row.id === id) ?? null);
    }

    public findByExternalItemIds(ids: readonly string[]): Promise<BankConnection[]> {
        return Promise.resolve(this.active().filter((row: BankConnection): boolean => ids.includes(row.externalItemId)));
    }

    public countAll(): Promise<number> {
        return Promise.resolve(this.active().length);
    }

    public insertIfAbsent(draft: ConnectionDraft): Promise<BankConnection | null> {
        if (this.active().some((row: BankConnection): boolean => row.externalItemId === draft.externalItemId)) {
            return Promise.resolve(null);
        }
        const row: BankConnection = this.build(draft);
        this.rows = [...this.rows, row];
        return Promise.resolve(row);
    }

    public resumePaused(): Promise<BankConnection[]> {
        return Promise.resolve(
            this.mutate((row: BankConnection): boolean => row.status === 'paused', { status: 'active', statusReason: null })
        );
    }

    public disconnectAll(): Promise<BankConnection[]> {
        return Promise.resolve(this.mutate((): boolean => true, { status: 'disconnected', statusReason: null, deletedAt: new Date() }));
    }

    public disconnectOne(id: string): Promise<BankConnection | null> {
        const changed: BankConnection[] = this.mutate((row: BankConnection): boolean => row.id === id, {
            status: 'disconnected',
            statusReason: null,
            deletedAt: new Date()
        });
        return Promise.resolve(changed[0] ?? null);
    }

    public listSyncableAcrossTenants(): Promise<ConnectionIdentity[]> {
        return Promise.resolve(
            this.active()
                .filter((row: BankConnection): boolean => row.status === 'active' || row.status === 'needs_attention')
                .map((row: BankConnection): ConnectionIdentity => ({ id: row.id, companyId: row.companyId }))
        );
    }

    public findIdentityAcrossTenants(id: string): Promise<ConnectionIdentity | null> {
        const row: BankConnection | undefined = this.rows.find((candidate: BankConnection): boolean => candidate.id === id);
        return Promise.resolve(row === undefined ? null : { id: row.id, companyId: row.companyId });
    }

    public listSyncable(): Promise<BankConnection[]> {
        return Promise.resolve(
            this.active().filter((row: BankConnection): boolean => row.status === 'active' || row.status === 'needs_attention')
        );
    }

    public applyState(id: string, state: Partial<BankConnection>): Promise<BankConnection | null> {
        return Promise.resolve(this.mutate((row: BankConnection): boolean => row.id === id, state)[0] ?? null);
    }

    public pauseSyncable(): Promise<BankConnection[]> {
        return Promise.resolve(
            this.mutate((row: BankConnection): boolean => row.status === 'active' || row.status === 'needs_attention', {
                status: 'paused',
                statusReason: 'credentials_invalid'
            })
        );
    }

    public recordSync(id: string, at: Date, succeeded: boolean): Promise<BankConnection | null> {
        const patch: Partial<BankConnection> = succeeded ? { lastSyncAt: at, lastSuccessAt: at } : { lastSyncAt: at };
        return Promise.resolve(this.mutate((row: BankConnection): boolean => row.id === id, patch)[0] ?? null);
    }

    public countByStatusAcrossTenants(): Promise<{ status: string; total: number }[]> {
        const totals: Map<string, number> = new Map<string, number>();
        for (const row of this.active()) {
            totals.set(row.status, (totals.get(row.status) ?? 0) + 1);
        }
        return Promise.resolve([...totals.entries()].map(([status, total]) => ({ status, total })));
    }

    public setStatus(id: string, status: string): void {
        this.mutate((row: BankConnection): boolean => row.id === id, { status });
    }

    private active(): BankConnection[] {
        return this.rows.filter((row: BankConnection): boolean => row.deletedAt === null);
    }

    private mutate(match: (row: BankConnection) => boolean, patch: Partial<BankConnection>): BankConnection[] {
        const changed: BankConnection[] = [];
        this.rows = this.rows.map((row: BankConnection): BankConnection => {
            if (row.deletedAt !== null || !match(row)) {
                return row;
            }
            const updated: BankConnection = { ...row, ...patch, updatedAt: new Date() };
            changed.push(updated);
            return updated;
        });
        return changed;
    }

    private build(draft: ConnectionDraft): BankConnection {
        return {
            id: nextId('connection'),
            companyId: COMPANY_ID,
            provider: 'pluggy',
            externalItemId: draft.externalItemId,
            connectorName: draft.connectorName,
            institutionLogoUrl: draft.institutionLogoUrl,
            status: draft.status,
            statusReason: draft.statusReason,
            providerStatus: draft.providerStatus,
            consentExpiresAt: draft.consentExpiresAt,
            lastSyncAt: null,
            lastSuccessAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null
        };
    }
}

export class InMemoryLinksRepository {
    public rows: BankConnectionAccount[] = [];

    public link(connectionId: string, accountId: string): void {
        this.rows = [
            ...this.rows,
            {
                id: nextId('link'),
                companyId: COMPANY_ID,
                connectionId,
                accountId,
                externalAccountId: `ext-${accountId}`,
                syncedThrough: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                deletedAt: null
            }
        ];
    }

    public listByConnections(ids: readonly string[]): Promise<BankConnectionAccount[]> {
        return Promise.resolve(
            this.rows.filter((row: BankConnectionAccount): boolean => row.deletedAt === null && ids.includes(row.connectionId))
        );
    }

    public upsertLink(connectionId: string, accountId: string, externalAccountId: string): Promise<BankConnectionAccount> {
        const existing: BankConnectionAccount | undefined = this.rows.find(
            (row: BankConnectionAccount): boolean =>
                row.deletedAt === null && row.connectionId === connectionId && row.externalAccountId === externalAccountId
        );
        if (existing !== undefined) {
            return Promise.resolve(existing);
        }
        const created: BankConnectionAccount = {
            id: nextId('link'),
            companyId: COMPANY_ID,
            connectionId,
            accountId,
            externalAccountId,
            syncedThrough: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null
        };
        this.rows = [...this.rows, created];
        return Promise.resolve(created);
    }

    public advance(id: string, syncedThrough: string): Promise<BankConnectionAccount | null> {
        const current: BankConnectionAccount | undefined = this.rows.find((row: BankConnectionAccount): boolean => row.id === id);
        if (current === undefined) {
            return Promise.resolve(null);
        }
        const updated: BankConnectionAccount = { ...current, syncedThrough: new Date(`${syncedThrough}T12:00:00`) };
        this.rows = this.rows.map((row: BankConnectionAccount): BankConnectionAccount => (row.id === id ? updated : row));
        return Promise.resolve(updated);
    }

    public unlinkConnections(ids: readonly string[]): Promise<BankConnectionAccount[]> {
        const removed: BankConnectionAccount[] = this.rows.filter(
            (row: BankConnectionAccount): boolean => row.deletedAt === null && ids.includes(row.connectionId)
        );
        this.rows = this.rows.map((row: BankConnectionAccount): BankConnectionAccount =>
            removed.includes(row) ? { ...row, deletedAt: new Date() } : row
        );
        return Promise.resolve(removed);
    }
}

export class InMemoryRunsRepository {
    public rows: BankSyncRun[] = [];

    public latestByConnections(ids: readonly string[]): Promise<BankSyncRun[]> {
        return Promise.resolve(this.rows.filter((row: BankSyncRun): boolean => ids.includes(row.connectionId)));
    }

    public begin(connectionId: string, trigger: string): Promise<BankSyncRun> {
        const run: BankSyncRun = {
            id: nextId('run'),
            companyId: COMPANY_ID,
            connectionId,
            trigger,
            status: 'running',
            accounts: 0,
            fetched: 0,
            inserted: 0,
            updated: 0,
            duplicates: 0,
            failureCode: null,
            startedAt: new Date(),
            finishedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null
        };
        this.rows = [...this.rows, run];
        return Promise.resolve(run);
    }

    public conclude(
        id: string,
        status: string,
        counts: { accounts: number; fetched: number; inserted: number; updated: number; duplicates: number },
        failureCode: string | null
    ): Promise<BankSyncRun | null> {
        return Promise.resolve(this.patch(id, { status, ...counts, failureCode, finishedAt: new Date() }));
    }

    public interruptStale(connectionId: string, startedBefore: Date): Promise<BankSyncRun[]> {
        const stale: BankSyncRun[] = this.rows.filter(
            (row: BankSyncRun): boolean => row.connectionId === connectionId && row.status === 'running' && row.startedAt < startedBefore
        );
        stale.forEach((row: BankSyncRun): void => {
            this.patch(row.id, { status: 'failed', failureCode: 'interrupted', finishedAt: new Date() });
        });
        return Promise.resolve(stale);
    }

    public findRunningSince(ids: readonly string[], since: Date): Promise<BankSyncRun[]> {
        return Promise.resolve(
            this.rows.filter(
                (row: BankSyncRun): boolean => ids.includes(row.connectionId) && row.status === 'running' && row.startedAt >= since
            )
        );
    }

    public pruneBeyond(connectionId: string, keep: number): Promise<number> {
        const own: BankSyncRun[] = this.rows
            .filter((row: BankSyncRun): boolean => row.connectionId === connectionId)
            .sort((left: BankSyncRun, right: BankSyncRun): number => right.startedAt.getTime() - left.startedAt.getTime());
        const surplus: Set<string> = new Set<string>(own.slice(keep).map((row: BankSyncRun): string => row.id));
        this.rows = this.rows.filter((row: BankSyncRun): boolean => !surplus.has(row.id));
        return Promise.resolve(surplus.size);
    }

    private patch(id: string, patch: Partial<BankSyncRun>): BankSyncRun | null {
        const current: BankSyncRun | undefined = this.rows.find((row: BankSyncRun): boolean => row.id === id);
        if (current === undefined) {
            return null;
        }
        const updated: BankSyncRun = { ...current, ...patch, updatedAt: new Date() };
        this.rows = this.rows.map((row: BankSyncRun): BankSyncRun => (row.id === id ? updated : row));
        return updated;
    }
}

export class RecordingPublisher extends QueuePublisherPort {
    public readonly published: { queue: QueueName; type: string; payload: unknown; options: PublishOptions | undefined }[] = [];

    public publish(queue: QueueName, type: string, payload: unknown, options?: PublishOptions): Promise<void> {
        this.published.push({ queue, type, payload, options });
        return Promise.resolve();
    }

    public remove(): Promise<void> {
        return Promise.resolve();
    }
}

export interface AccountSummary {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly numberLast4: string | null;
}

const PATH_DEFAULTS: Pick<
    ConfigType<typeof bankConnectionsConfig>,
    | 'PLUGGY_AUTH_PATH'
    | 'PLUGGY_ITEM_PATH'
    | 'PLUGGY_CONNECT_TOKEN_PATH'
    | 'PLUGGY_CONNECTORS_PATH'
    | 'PLUGGY_ACCOUNTS_PATH'
    | 'PLUGGY_TRANSACTIONS_V2_PATH'
    | 'PLUGGY_TRANSACTIONS_LEGACY_PATH'
> = {
    PLUGGY_AUTH_PATH: '/auth',
    PLUGGY_ITEM_PATH: '/items',
    PLUGGY_CONNECT_TOKEN_PATH: '/connect_token',
    PLUGGY_CONNECTORS_PATH: '/connectors',
    PLUGGY_ACCOUNTS_PATH: '/accounts',
    PLUGGY_TRANSACTIONS_V2_PATH: '/v2/transactions',
    PLUGGY_TRANSACTIONS_LEGACY_PATH: '/transactions'
};

export function configOf(overrides: Partial<ConfigType<typeof bankConnectionsConfig>> = {}): ConfigType<typeof bankConnectionsConfig> {
    return {
        PLUGGY_DRIVER: 'mock',
        PLUGGY_BASE_URL: 'https://pluggy.invalid',
        PLUGGY_HTTP_TIMEOUT_MS: 1000,
        PLUGGY_WEBHOOK_BASE_URL: null,
        ...PATH_DEFAULTS,
        PLUGGY_TRANSACTIONS_API: 'v2',
        PLUGGY_SYNC_JOBS_PER_MINUTE: 30,
        PLUGGY_SYNC_SPACING_MS: 2000,
        PLUGGY_INITIAL_HISTORY_DAYS: 365,
        PLUGGY_SHIFT_INSTALLMENT_DATES: false,
        PLUGGY_ENABLED: true,
        MOCK_PLUGGY_FORCE_401: false,
        MOCK_PLUGGY_REVOKED_ITEMS: [],
        ...overrides
    };
}

export interface Fixture {
    readonly credentials: InMemoryCredentialsRepository;
    readonly connections: InMemoryConnectionsRepository;
    readonly links: InMemoryLinksRepository;
    readonly runs: InMemoryRunsRepository;
    readonly publisher: RecordingPublisher;
    readonly logCalls: unknown[];
    readonly metricCalls: unknown[];
    readonly accountService: { findByIds: ReturnType<typeof vi.fn>; removeProviderAccounts: ReturnType<typeof vi.fn> };
    readonly client: PluggyClientPort;
    readonly vault: CredentialsVaultService;
    readonly credentialsApplication: CredentialsApplication;
    readonly connectionsApplication: ConnectionsApplication;
    readonly pluggyConnectApplication: PluggyConnectApplication;
    readonly webhookUrls: PluggyWebhookUrlService;
    readonly eraser: PluggyCredentialsEraser;
    readonly exporter: BankConnectionsExporter;
    readonly credentialsDomain: PluggyCredentialsDomain;
    readonly connectionDomain: BankConnectionDomain;
    readonly sealer: LocalSecretSealerDriver;
}

const MASTER_KEY: string = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';

function contextOf(companyId: string): AppContext {
    const data: { requestId: string; companyId: string; locale: 'pt-BR' } = { requestId: 'request-1', companyId, locale: 'pt-BR' };
    return {
        get: () => data,
        getOrNull: () => data,
        run: <T>(_data: unknown, fn: () => T): T => fn(),
        enrich: (): void => undefined
    };
}

interface Observability {
    readonly logCalls: unknown[];
    readonly metricCalls: unknown[];
    readonly logs: BankConnectionsLogService;
    readonly metrics: BankConnectionsMetricsService;
}

function capturingObservability(): Observability {
    const logCalls: unknown[] = [];
    const metricCalls: unknown[] = [];
    const record = (entry: unknown): number => logCalls.push(entry);
    const track = (...args: unknown[]): number => metricCalls.push(args);
    const logService: LogService = { info: record, warn: record, error: record, debug: record } as unknown as LogService;
    const metricsService: MetricsService = { count: track, observe: track, gauge: track } as unknown as MetricsService;
    return {
        logCalls,
        metricCalls,
        logs: new BankConnectionsLogService(logService),
        metrics: new BankConnectionsMetricsService(metricsService)
    };
}

function fakeAccountService(): Fixture['accountService'] {
    return {
        findByIds: vi
            .fn()
            .mockImplementation((ids: readonly string[]): Promise<AccountSummary[]> =>
                Promise.resolve(
                    ids.map((id: string): AccountSummary => ({ id, name: `Conta ${id}`, kind: 'checking', numberLast4: '1234' }))
                )
            ),
        removeProviderAccounts: vi.fn().mockResolvedValue(0)
    };
}

interface Stores {
    readonly credentials: InMemoryCredentialsRepository;
    readonly connections: InMemoryConnectionsRepository;
    readonly links: InMemoryLinksRepository;
    readonly runs: InMemoryRunsRepository;
}

function newStores(): Stores {
    return {
        credentials: new InMemoryCredentialsRepository(),
        connections: new InMemoryConnectionsRepository(),
        links: new InMemoryLinksRepository(),
        runs: new InMemoryRunsRepository()
    };
}

interface Domains {
    readonly credentialsDomain: PluggyCredentialsDomain;
    readonly connectionDomain: BankConnectionDomain;
}

function newDomains(stores: Stores): Domains {
    return {
        credentialsDomain: new PluggyCredentialsDomain(stores.credentials as never),
        connectionDomain: new BankConnectionDomain(stores.connections as never, stores.links as never, stores.runs as never)
    };
}

interface Core {
    readonly context: AppContext;
    readonly sealer: LocalSecretSealerDriver;
    readonly vault: CredentialsVaultService;
    readonly availability: PluggyAvailabilityService;
    readonly client: PluggyClientPort;
    readonly publisher: RecordingPublisher;
    readonly accountService: Fixture['accountService'];
}

type BuildOptions = { config?: Partial<ConfigType<typeof bankConnectionsConfig>>; client?: PluggyClientPort };

function newCore(options: BuildOptions, domains: Domains, observability: Observability): Core {
    const context: AppContext = contextOf(COMPANY_ID);
    ContextHolder.set(context);
    const sealer: LocalSecretSealerDriver = new LocalSecretSealerDriver(MASTER_KEY);
    const inner: PluggyClientPort = options.client ?? new MockPluggyClientDriver(configOf(options.config), new SpendingDatasetService());
    return {
        context,
        sealer,
        vault: new CredentialsVaultService(domains.credentialsDomain, sealer, context, configOf(options.config)),
        availability: new PluggyAvailabilityService(configOf(options.config)),
        client: new ObservedPluggyClient(inner, observability.logs, observability.metrics),
        publisher: new RecordingPublisher(),
        accountService: fakeAccountService()
    };
}

export function buildFixture(options: BuildOptions = {}): Fixture {
    TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
    const observability: Observability = capturingObservability();
    const stores: Stores = newStores();
    const domains: Domains = newDomains(stores);
    const core: Core = newCore(options, domains, observability);
    return {
        ...stores,
        ...domains,
        ...core,
        ...wireApplications(core, domains, observability, options),
        logCalls: observability.logCalls,
        metricCalls: observability.metricCalls,
        eraser: new PluggyCredentialsEraser(domains.credentialsDomain),
        exporter: new BankConnectionsExporter(domains.credentialsDomain, domains.connectionDomain)
    };
}

export function fakeHmacHex(value: string): string {
    let hash: bigint = 0xcbf29ce484222325n;
    for (const char of value) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0) ?? 0)) * 0x100000001b3n);
    }
    return hash.toString(16).padStart(16, '0').repeat(4);
}

interface Shared {
    readonly authenticator: PluggyAuthenticatorService;
    readonly sync: BankSyncPublisherService;
    readonly accounts: FinancialAccountService;
    readonly views: ConnectionViewService;
    readonly registrar: ItemRegistrationService;
}

function sharedOf(core: Core, domains: Domains, observability: Observability): Shared {
    const authenticator: PluggyAuthenticatorService = new PluggyAuthenticatorService(core.client, core.vault, core.availability);
    const sync: BankSyncPublisherService = new BankSyncPublisherService(core.publisher, core.context, observability.logs);
    const accounts: FinancialAccountService = core.accountService as unknown as FinancialAccountService;
    const logos: InstitutionLogoService = new InstitutionLogoService({ sha256Hex: (value: string): string => `sig-${value}` });
    const views: ConnectionViewService = new ConnectionViewService(domains.connectionDomain, accounts, logos);
    const registrar: ItemRegistrationService = new ItemRegistrationService(
        core.client,
        domains.connectionDomain,
        views,
        sync,
        observability.logs
    );
    return { authenticator, sync, accounts, views, registrar };
}

function wireApplications(
    core: Core,
    domains: Domains,
    observability: Observability,
    options: BuildOptions
): Pick<Fixture, 'credentialsApplication' | 'connectionsApplication' | 'pluggyConnectApplication' | 'webhookUrls'> {
    const { authenticator, sync, accounts, views, registrar }: Shared = sharedOf(core, domains, observability);
    const { logs, metrics }: Observability = observability;
    const { vault, client, publisher, context }: Core = core;
    const connectionDomain: BankConnectionDomain = domains.connectionDomain;
    const webhookUrls: PluggyWebhookUrlService = new PluggyWebhookUrlService({ sha256Hex: fakeHmacHex }, configOf(options.config));
    return {
        credentialsApplication: new CredentialsApplication(vault, authenticator, connectionDomain, accounts, sync, logs, metrics),
        connectionsApplication: new ConnectionsApplication(vault, authenticator, registrar, connectionDomain, views, accounts),
        pluggyConnectApplication: new PluggyConnectApplication(
            authenticator,
            vault,
            client,
            registrar,
            webhookUrls,
            publisher,
            context,
            logs
        ),
        webhookUrls
    };
}

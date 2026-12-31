import { ConfigType } from '@nestjs/config';
import { AppContext } from '../../src/core/context/app-context.port';
import { LogService } from '../../src/core/observability/log.service';
import { MetricsService } from '../../src/core/observability/metrics.service';
import { ConnectionSyncApplication } from '../../src/modules/bank-connections/application/connection-sync.application';
import { ManualSyncApplication } from '../../src/modules/bank-connections/application/manual-sync.application';
import { SyncFanoutApplication } from '../../src/modules/bank-connections/application/sync-fanout.application';
import { bankConnectionsConfig } from '../../src/modules/bank-connections/config/bank-connections.config';
import { BankConnection } from '../../src/modules/bank-connections/domain/bank-connections.types';
import { ConnectionLinkDomain } from '../../src/modules/bank-connections/domain/connection-link.domain';
import { SyncRunDomain } from '../../src/modules/bank-connections/domain/sync-run.domain';
import { AuthorizationCheckPublisherService } from '../../src/modules/bank-connections/services/authorization-check-publisher.service';
import { BankConnectionReaderService } from '../../src/modules/bank-connections/services/bank-connection-reader.service';
import { BankConnectionsLogService } from '../../src/modules/bank-connections/services/bank-connections-log.service';
import { BankConnectionsMetricsService } from '../../src/modules/bank-connections/services/bank-connections-metrics.service';
import { BankSyncPublisherService } from '../../src/modules/bank-connections/services/bank-sync-publisher.service';
import { ConnectionDataSyncService } from '../../src/modules/bank-connections/services/connection-data-sync.service';
import { MalvoAccountSyncService } from '../../src/modules/bank-connections/services/malvo-account-sync.service';
import { MalvoAuthenticatorService } from '../../src/modules/bank-connections/services/malvo-authenticator.service';
import { MalvoAvailabilityService } from '../../src/modules/bank-connections/services/malvo-availability.service';
import { MalvoTransactionSyncService } from '../../src/modules/bank-connections/services/malvo-transaction-sync.service';
import { CompanyTimezoneService } from '../../src/modules/identity/services/company-timezone.service';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import {
    IngestionBatch,
    IngestionResult,
    TransactionIngestionService
} from '../../src/modules/transactions/services/transaction-ingestion.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { buildFixture, COMPANY_ID, configOf, Fixture } from './bank-connections-fakes';

export interface FakeAccount {
    readonly id: string;
    readonly provider: string;
    readonly externalId: string;
    readonly kind: string;
    readonly name: string;
    readonly currency: string;
    readonly numberLast4: string | null;
    readonly institutionName: string | null;
}

interface ProviderAccountInput {
    readonly provider: string;
    readonly externalId: string;
    readonly kind: string;
    readonly name: string;
    readonly currency: string;
    readonly numberLast4?: string | null;
    readonly institutionName?: string | null;
}

export class FakeFinancialAccounts {
    public readonly rows: Map<string, FakeAccount> = new Map<string, FakeAccount>();
    public failFor: ReadonlySet<string> = new Set<string>();

    public upsertProviderAccount(input: ProviderAccountInput): Promise<FakeAccount> {
        if (this.failFor.has(input.externalId)) {
            return Promise.reject(new Error('account limit'));
        }
        const existing: FakeAccount | undefined = this.rows.get(input.externalId);
        const row: FakeAccount = {
            id: existing?.id ?? `account-${input.externalId}`,
            provider: input.provider,
            externalId: input.externalId,
            kind: input.kind,
            name: existing?.name ?? input.name,
            currency: input.currency,
            numberLast4: input.numberLast4 ?? null,
            institutionName: input.institutionName ?? null
        };
        this.rows.set(input.externalId, row);
        return Promise.resolve(row);
    }
}

export class RecordingIngestion {
    public readonly batches: IngestionBatch[] = [];
    public failForAccount: ReadonlySet<string> = new Set<string>();
    private readonly seen: Set<string> = new Set<string>();

    public ingest(batch: IngestionBatch): Promise<IngestionResult> {
        if (this.failForAccount.has(batch.accountId)) {
            return Promise.reject(new Error('ingestion failed'));
        }
        this.batches.push(batch);
        let inserted: number = 0;
        let unchanged: number = 0;
        for (const item of batch.items) {
            const key: string = `${batch.accountId}|${item.externalId}`;
            if (this.seen.has(key)) {
                unchanged += 1;
                continue;
            }
            this.seen.add(key);
            inserted += 1;
        }
        return Promise.resolve({ inserted, updated: 0, unchanged, duplicates: 0, superseded: 0, rejected: 0 });
    }

    public items(): IngestionBatch['items'][number][] {
        return this.batches.flatMap((batch: IngestionBatch) => [...batch.items]);
    }
}

export interface SyncFixture extends Fixture {
    readonly financialAccounts: FakeFinancialAccounts;
    readonly ingestion: RecordingIngestion;
    readonly today: { value: string };
    readonly logEntries: unknown[];
    readonly metricEntries: unknown[];
    readonly authenticator: MalvoAuthenticatorService;
    readonly syncApplication: ConnectionSyncApplication;
    readonly fanoutApplication: SyncFanoutApplication;
    readonly manualApplication: ManualSyncApplication;
    readonly runDomain: SyncRunDomain;
    readonly linkDomain: ConnectionLinkDomain;
    readonly reader: BankConnectionReaderService;
    readonly config: ConfigType<typeof bankConnectionsConfig>;
}

interface SyncObservability {
    readonly logEntries: unknown[];
    readonly metricEntries: unknown[];
    readonly logs: BankConnectionsLogService;
    readonly metrics: BankConnectionsMetricsService;
}

function syncObservability(): SyncObservability {
    const logEntries: unknown[] = [];
    const metricEntries: unknown[] = [];
    const record = (entry: unknown): number => logEntries.push(entry);
    const track = (...args: unknown[]): number => metricEntries.push(args);
    const logService: LogService = { info: record, warn: record, error: record, debug: record } as unknown as LogService;
    const metricsService: MetricsService = { count: track, observe: track, gauge: track } as unknown as MetricsService;
    return {
        logEntries,
        metricEntries,
        logs: new BankConnectionsLogService(logService),
        metrics: new BankConnectionsMetricsService(metricsService)
    };
}

interface Collaborators {
    readonly financialAccounts: FakeFinancialAccounts;
    readonly ingestion: RecordingIngestion;
    readonly today: { value: string };
    readonly runDomain: SyncRunDomain;
    readonly linkDomain: ConnectionLinkDomain;
}

function collaboratorsOf(fixture: Fixture): Collaborators {
    return {
        financialAccounts: new FakeFinancialAccounts(),
        ingestion: new RecordingIngestion(),
        today: { value: DateUtil.todayInBrazil() },
        runDomain: new SyncRunDomain(fixture.runs as never),
        linkDomain: new ConnectionLinkDomain(fixture.links as never)
    };
}

function accountSyncOf(fixture: Fixture, parts: Collaborators, observability: SyncObservability): MalvoAccountSyncService {
    return new MalvoAccountSyncService(
        fixture.client,
        parts.financialAccounts as unknown as FinancialAccountService,
        parts.linkDomain,
        observability.logs
    );
}

function transactionSyncOf(
    fixture: Fixture,
    parts: Collaborators,
    observability: SyncObservability,
    config: ConfigType<typeof bankConnectionsConfig>
): MalvoTransactionSyncService {
    return new MalvoTransactionSyncService(
        fixture.client,
        parts.ingestion as unknown as TransactionIngestionService,
        parts.linkDomain,
        observability.logs,
        config
    );
}

function dataSyncOf(
    fixture: Fixture,
    parts: Collaborators,
    observability: SyncObservability,
    config: ConfigType<typeof bankConnectionsConfig>
): ConnectionDataSyncService {
    const timezone: CompanyTimezoneService = {
        todayInCompany: () => Promise.resolve(parts.today.value)
    } as unknown as CompanyTimezoneService;
    return new ConnectionDataSyncService(
        fixture.client,
        fixture.connectionDomain,
        accountSyncOf(fixture, parts, observability),
        transactionSyncOf(fixture, parts, observability, config),
        timezone,
        fixture.locks,
        observability.logs
    );
}

function syncAppOf(
    fixture: Fixture,
    parts: Collaborators,
    observability: SyncObservability,
    config: ConfigType<typeof bankConnectionsConfig>,
    reader: BankConnectionReaderService,
    authenticator: MalvoAuthenticatorService
): ConnectionSyncApplication {
    return new ConnectionSyncApplication(
        reader,
        fixture.connectionDomain,
        parts.runDomain,
        authenticator,
        dataSyncOf(fixture, parts, observability, config),
        observability.logs,
        observability.metrics
    );
}

function fanoutAppOf(
    fixture: Fixture,
    reader: BankConnectionReaderService,
    publisher: BankSyncPublisherService,
    availability: MalvoAvailabilityService,
    observability: SyncObservability,
    config: ConfigType<typeof bankConnectionsConfig>
): SyncFanoutApplication {
    return new SyncFanoutApplication(
        reader,
        publisher,
        new AuthorizationCheckPublisherService(fixture.publisher, observability.logs),
        availability,
        observability.logs,
        observability.metrics,
        config
    );
}

function applicationsOf(
    fixture: Fixture,
    parts: Collaborators,
    observability: SyncObservability,
    config: ConfigType<typeof bankConnectionsConfig>
): Pick<SyncFixture, 'authenticator' | 'syncApplication' | 'fanoutApplication' | 'manualApplication' | 'reader'> {
    const reader: BankConnectionReaderService = new BankConnectionReaderService(fixture.connectionDomain);
    const context: AppContext = { getOrNull: () => ({ companyId: COMPANY_ID }) } as unknown as AppContext;
    const publisher: BankSyncPublisherService = new BankSyncPublisherService(fixture.publisher, context, observability.logs);
    const availability: MalvoAvailabilityService = new MalvoAvailabilityService(config);
    const authenticator: MalvoAuthenticatorService = new MalvoAuthenticatorService(fixture.client, availability, config);
    return {
        reader,
        authenticator,
        syncApplication: syncAppOf(fixture, parts, observability, config, reader, authenticator),
        fanoutApplication: fanoutAppOf(fixture, reader, publisher, availability, observability, config),
        manualApplication: new ManualSyncApplication(availability, fixture.connectionDomain, parts.runDomain, publisher)
    };
}

export function buildSyncFixture(
    options: Parameters<typeof buildFixture>[0] = {},
    overrides: Partial<ConfigType<typeof bankConnectionsConfig>> = {}
): SyncFixture {
    const mergedConfig: Partial<ConfigType<typeof bankConnectionsConfig>> = { ...options.config, ...overrides };
    const fixture: Fixture = buildFixture({ ...options, config: mergedConfig });
    const config: ConfigType<typeof bankConnectionsConfig> = configOf(mergedConfig);
    const observability: SyncObservability = syncObservability();
    const parts: Collaborators = collaboratorsOf(fixture);
    return {
        ...fixture,
        ...parts,
        ...applicationsOf(fixture, parts, observability, config),
        logEntries: observability.logEntries,
        metricEntries: observability.metricEntries,
        config
    };
}

export function connectionOf(fixture: Fixture, index: number = 0): BankConnection {
    const row: BankConnection | undefined = fixture.connections.rows[index];
    if (row === undefined) {
        throw new Error('connection not seeded');
    }
    return row;
}

export { COMPANY_ID };

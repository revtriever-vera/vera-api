import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { DateUtil } from '../../../shared/utils/date.util';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    DatasetAccount,
    DatasetTransaction,
    SpendingDataset,
    SpendingDatasetService
} from '../../transactions/services/spending-dataset.service';
import { bankConnectionsConfig } from '../config/bank-connections.config';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import {
    MalvoAccount,
    MalvoClientPort,
    MalvoConnector,
    MalvoConnectorsQuery,
    MalvoCreateItemInput,
    MalvoItem,
    MalvoItemWithAuthorization,
    MalvoParty,
    MalvoPaymentData,
    MalvoTransaction,
    MalvoTransactionPage,
    MalvoTransactionQuery
} from '../ports/malvo-client.port';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

export const MOCK_INVALID_SECRET: string = 'mock-invalid-secret';
export const MOCK_UNAVAILABLE_SECRET: string = 'mock-unavailable-secret';
export const MOCK_ITEM_NUBANK: string = '00000000-0000-4000-8000-00000000a001';
export const MOCK_ITEM_ITAU: string = '00000000-0000-4000-8000-00000000a002';
export const MOCK_ITEM_NOT_FOUND: string = '00000000-0000-4000-8000-00000000a404';
export const MOCK_ITEM_LOGIN_ERROR: string = '00000000-0000-4000-8000-00000000a409';
export const MOCK_CONNECTOR_NUBANK: number = 612;
export const MOCK_CONNECTOR_ITAU: number = 201;
export const MOCK_CONNECTOR_OFFLINE: number = 202;
export const MOCK_CONNECTOR_SANDBOX: number = 7;
export const MOCK_CONNECTOR_SANDBOX_BANK: number = 10;
export const MOCK_CONNECTOR_PJ: number = 8;
export const MOCK_CONNECTOR_FOREIGN: number = 901;
export const MOCK_CONNECTOR_PASSWORD: number = 1;
export const MOCK_PAGE_SIZE: number = 50;

const MOCK_API_KEY: string = 'mock-api-key';
const CONSENT_DAYS: number = 90;
const DAY_MS: number = 86_400_000;
const CREDIT_ACCOUNT_TYPE: string = 'CREDIT';
const BANK_ACCOUNT_TYPE: string = 'BANK';
const CREDIT_KIND: string = 'credit_card';
const MINOR_UNITS: number = 100;
const SERVICE_UNAVAILABLE: number = 503;

interface MockTemplate {
    readonly connectorName: string;
    readonly institutionLogoUrl: string | null;
    readonly status: string;
    readonly executionStatus: string | null;
    readonly accountKeys: readonly string[];
}

export interface MockConnectorBehavior {
    readonly status?: string;
    readonly executionStatus?: string | null;
    readonly authorizationUrl?: string | null;
    readonly clientUserId?: string | null;
}

export interface MockItemRegistration {
    readonly id: string;
    readonly clientUserId: string | null;
    readonly status?: string;
    readonly executionStatus?: string | null;
    readonly connectorName?: string;
    readonly institutionLogoUrl?: string | null;
    readonly accountKeys?: readonly string[];
    readonly customAccounts?: readonly MalvoAccount[];
    readonly customTransactions?: Readonly<Record<string, readonly MalvoTransaction[]>>;
    readonly reauthorizeUrl?: string | null;
    readonly reauthorizeStatus?: string;
    readonly reauthorizeExecutionStatus?: string | null;
}

interface StoredMockItem extends MockTemplate {
    readonly clientUserId: string | null;
    readonly customAccounts: readonly MalvoAccount[] | null;
    readonly reauthorizeUrl: string | null;
    readonly reauthorizeStatus: string | null;
    readonly reauthorizeExecutionStatus: string | null;
}

const DEFAULT_CONNECTORS: readonly MalvoConnector[] = [
    {
        id: MOCK_CONNECTOR_NUBANK,
        name: 'Nubank',
        institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
        country: 'BR',
        type: 'PERSONAL_BANK',
        credentialNames: ['cpf'],
        isSandbox: false,
        healthStatus: 'ONLINE'
    },
    {
        id: MOCK_CONNECTOR_ITAU,
        name: 'Itaú',
        institutionLogoUrl: 'https://logos.example/connectors/itau.png',
        country: 'BR',
        type: 'PERSONAL_BANK',
        credentialNames: ['cpf'],
        isSandbox: false,
        healthStatus: 'ONLINE'
    },
    {
        id: MOCK_CONNECTOR_OFFLINE,
        name: 'Banco Indisponível',
        institutionLogoUrl: null,
        country: 'BR',
        type: 'PERSONAL_BANK',
        credentialNames: ['cpf'],
        isSandbox: false,
        healthStatus: 'OFFLINE'
    },
    {
        id: MOCK_CONNECTOR_SANDBOX,
        name: 'Malvo Bank Open Finance',
        institutionLogoUrl: null,
        country: 'BR',
        type: 'PERSONAL_BANK',
        credentialNames: ['cpf'],
        isSandbox: true,
        healthStatus: 'ONLINE'
    },
    {
        id: MOCK_CONNECTOR_SANDBOX_BANK,
        name: 'Itaú Sandbox',
        institutionLogoUrl: null,
        country: 'BR',
        type: 'PERSONAL_BANK',
        credentialNames: ['cpf'],
        isSandbox: true,
        healthStatus: 'ONLINE'
    },
    {
        id: MOCK_CONNECTOR_PJ,
        name: 'Malvo Bank Empresas Open Finance',
        institutionLogoUrl: null,
        country: 'BR',
        type: 'BUSINESS_BANK',
        credentialNames: ['cnpj', 'cpf'],
        isSandbox: true,
        healthStatus: 'ONLINE'
    },
    {
        id: MOCK_CONNECTOR_FOREIGN,
        name: 'Foreign Bank',
        institutionLogoUrl: null,
        country: 'GB',
        type: 'PERSONAL_BANK',
        credentialNames: ['cpf'],
        isSandbox: false,
        healthStatus: 'ONLINE'
    },
    {
        id: MOCK_CONNECTOR_PASSWORD,
        name: 'Malvo Bank',
        institutionLogoUrl: null,
        country: 'BR',
        type: 'PERSONAL_BANK',
        credentialNames: ['user', 'password'],
        isSandbox: true,
        healthStatus: 'ONLINE'
    }
];

const DEFAULT_CONNECTOR_ACCOUNTS: ReadonlyMap<number, readonly string[]> = new Map<number, readonly string[]>([
    [MOCK_CONNECTOR_NUBANK, ['nubank-checking', 'nubank-card']],
    [MOCK_CONNECTOR_ITAU, ['itau-checking']],
    [MOCK_CONNECTOR_SANDBOX, ['nubank-checking', 'nubank-card']],
    [MOCK_CONNECTOR_SANDBOX_BANK, ['itau-checking']]
]);

const DEFAULT_TEMPLATES: ReadonlyMap<string, MockTemplate> = new Map<string, MockTemplate>([
    [
        MOCK_ITEM_NUBANK,
        {
            connectorName: 'Nubank',
            institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            accountKeys: ['nubank-checking', 'nubank-card']
        }
    ],
    [
        MOCK_ITEM_ITAU,
        {
            connectorName: 'Itaú',
            institutionLogoUrl: 'https://logos.example/connectors/itau.png',
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            accountKeys: ['itau-checking']
        }
    ],
    [
        MOCK_ITEM_LOGIN_ERROR,
        {
            connectorName: 'Banco Teste',
            institutionLogoUrl: 'https://logos.example/connectors/banco-teste.png',
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR',
            accountKeys: []
        }
    ]
]);

const BASE_TEMPLATE: MockTemplate = {
    connectorName: 'Banco Mock',
    institutionLogoUrl: null,
    status: 'UPDATED',
    executionStatus: 'SUCCESS',
    accountKeys: []
};

function pick<T>(value: T | undefined, fallback: T): T {
    if (value === undefined) {
        return fallback;
    }
    return value;
}

function storedItemOf(seed: MockItemRegistration, base: MockTemplate): StoredMockItem {
    return {
        clientUserId: seed.clientUserId,
        connectorName: pick(seed.connectorName, base.connectorName),
        institutionLogoUrl: pick(seed.institutionLogoUrl, base.institutionLogoUrl),
        status: pick(seed.status, base.status),
        executionStatus: pick(seed.executionStatus, base.executionStatus),
        accountKeys: pick(seed.accountKeys, base.accountKeys),
        customAccounts: seed.customAccounts ?? null,
        reauthorizeUrl: seed.reauthorizeUrl ?? null,
        reauthorizeStatus: seed.reauthorizeStatus ?? null,
        reauthorizeExecutionStatus: seed.reauthorizeExecutionStatus ?? null
    };
}

function createdStoredItem(
    connector: MalvoConnector,
    input: MalvoCreateItemInput,
    behavior: MockConnectorBehavior | undefined
): StoredMockItem {
    return {
        clientUserId: behavior?.clientUserId === undefined ? input.clientUserId : behavior.clientUserId,
        connectorName: connector.name,
        institutionLogoUrl: connector.institutionLogoUrl,
        status: behavior?.status ?? 'UPDATED',
        executionStatus: behavior?.executionStatus === undefined ? 'SUCCESS' : behavior.executionStatus,
        accountKeys: DEFAULT_CONNECTOR_ACCOUNTS.get(connector.id) ?? [],
        customAccounts: null,
        reauthorizeUrl: null,
        reauthorizeStatus: null,
        reauthorizeExecutionStatus: null
    };
}

function toMalvoItem(id: string, item: StoredMockItem): MalvoItem {
    return {
        id,
        clientUserId: item.clientUserId,
        status: item.status,
        executionStatus: item.executionStatus,
        connectorName: item.connectorName,
        institutionLogoUrl: item.institutionLogoUrl,
        lastUpdatedAt: new Date(),
        consentExpiresAt: new Date(Date.now() + CONSENT_DAYS * DAY_MS)
    };
}

function cursorOffset(cursor: string | null): number {
    const offset: number = Number.parseInt(cursor ?? '', 10);
    return Number.isInteger(offset) && offset > 0 ? offset : 0;
}

function paginate(items: readonly MalvoTransaction[], cursor: string | null): MalvoTransactionPage {
    const offset: number = cursorOffset(cursor);
    const next: number = offset + MOCK_PAGE_SIZE;
    return {
        items: items.slice(offset, next),
        next: next < items.length ? String(next) : null
    };
}

function paymentDataOf(transaction: DatasetTransaction): MalvoPaymentData | null {
    if (transaction.counterpartyName === null) {
        return null;
    }
    const party: MalvoParty = { name: transaction.counterpartyName, documentNumber: transaction.counterpartyDocument };
    return transaction.amountMinor < 0 ? { payer: null, receiver: party } : { payer: party, receiver: null };
}

function toMockTransaction(transaction: DatasetTransaction, credit: boolean): MalvoTransaction {
    const signed: number = credit ? -transaction.amountMinor : transaction.amountMinor;
    return {
        id: `mock-${transaction.key}`,
        accountId: transaction.accountKey,
        date: transaction.date,
        description: transaction.description,
        descriptionRaw: null,
        amount: signed / MINOR_UNITS,
        currencyCode: 'BRL',
        amountInAccountCurrency: null,
        status: 'POSTED',
        categoryId: transaction.providerCategoryId,
        paymentData: paymentDataOf(transaction),
        merchant: null,
        installmentNumber: null,
        installmentTotal: null
    };
}

function toMockAccount(account: DatasetAccount): MalvoAccount {
    return {
        id: account.key,
        type: account.kind === CREDIT_KIND ? CREDIT_ACCOUNT_TYPE : BANK_ACCOUNT_TYPE,
        subtype: account.kind === CREDIT_KIND ? 'CREDIT_CARD' : 'CHECKING_ACCOUNT',
        name: account.name,
        marketingName: null,
        number: account.numberLast4,
        currencyCode: account.currency
    };
}

@Injectable()
export class MockMalvoClientDriver extends MalvoClientPort {
    private readonly registered: Map<string, StoredMockItem> = new Map<string, StoredMockItem>();
    private readonly owners: Map<string, string | null> = new Map<string, string | null>();
    private readonly customTransactions: Map<string, readonly MalvoTransaction[]> = new Map<string, readonly MalvoTransaction[]>();
    private readonly deleted: Set<string> = new Set<string>();
    private readonly connectorBehaviors: Map<number, MockConnectorBehavior> = new Map<number, MockConnectorBehavior>();
    private customConnectors: readonly MalvoConnector[] | null = null;

    public constructor(
        @Inject(bankConnectionsConfig.KEY) private readonly config: ConfigType<typeof bankConnectionsConfig>,
        private readonly datasets: SpendingDatasetService
    ) {
        super();
    }

    public bindOwner(itemId: string, clientUserId: string | null): void {
        this.owners.set(itemId.toLowerCase(), clientUserId);
    }

    public configureConnector(connectorId: number, behavior: MockConnectorBehavior): void {
        this.connectorBehaviors.set(connectorId, behavior);
    }

    public registerConnectors(connectors: readonly MalvoConnector[]): void {
        this.customConnectors = connectors;
    }

    public deletedItemIds(): string[] {
        return [...this.deleted];
    }

    public registerItem(seed: MockItemRegistration): void {
        const key: string = seed.id.toLowerCase();
        const base: MockTemplate = DEFAULT_TEMPLATES.get(key) ?? BASE_TEMPLATE;
        this.deleted.delete(key);
        this.registered.set(key, storedItemOf(seed, base));
        for (const [accountId, rows] of Object.entries(seed.customTransactions ?? {})) {
            this.customTransactions.set(accountId, rows);
        }
    }

    public reset(): void {
        this.registered.clear();
        this.owners.clear();
        this.customTransactions.clear();
        this.deleted.clear();
        this.connectorBehaviors.clear();
        this.customConnectors = null;
    }

    public authenticate(credentials: MalvoCredentialsPlain): Promise<MalvoSession> {
        const secret: string = credentials.pair().clientSecret;
        if (this.config.MOCK_MALVO_FORCE_401 || secret === MOCK_INVALID_SECRET) {
            return Promise.reject(new MalvoAuthRejectedError());
        }
        if (secret === MOCK_UNAVAILABLE_SECRET) {
            return Promise.reject(new MalvoUnavailableError('server_error', SERVICE_UNAVAILABLE, null));
        }
        return Promise.resolve(new MalvoSession(MOCK_API_KEY));
    }

    public listConnectors(_session: MalvoSession, query: MalvoConnectorsQuery): Promise<readonly MalvoConnector[]> {
        const source: readonly MalvoConnector[] = this.customConnectors ?? DEFAULT_CONNECTORS;
        return Promise.resolve(source.filter((connector: MalvoConnector): boolean => query.includeSandbox || !connector.isSandbox));
    }

    public createItem(_session: MalvoSession, input: MalvoCreateItemInput): Promise<MalvoItemWithAuthorization> {
        const connector: MalvoConnector | undefined = (this.customConnectors ?? DEFAULT_CONNECTORS).find(
            (candidate: MalvoConnector): boolean => candidate.id === input.connectorId
        );
        if (connector === undefined) {
            return Promise.reject(new MalvoNotFoundError());
        }
        const behavior: MockConnectorBehavior | undefined = this.connectorBehaviors.get(connector.id);
        const id: string = IdUtil.newId();
        const stored: StoredMockItem = createdStoredItem(connector, input, behavior);
        this.registered.set(id.toLowerCase(), stored);
        return Promise.resolve({ item: toMalvoItem(id, stored), authorizationUrl: behavior?.authorizationUrl ?? null });
    }

    public reauthorizeItem(_session: MalvoSession, itemId: string, _oauthRedirectUri: string | null): Promise<MalvoItemWithAuthorization> {
        const key: string = itemId.toLowerCase();
        const existing: StoredMockItem | null = this.resolveItem(key);
        if (existing === null || this.isUnavailable(key)) {
            return Promise.reject(new MalvoNotFoundError());
        }
        const updated: StoredMockItem = {
            ...existing,
            status: existing.reauthorizeStatus ?? existing.status,
            executionStatus: existing.reauthorizeExecutionStatus ?? existing.executionStatus
        };
        this.registered.set(key, updated);
        return Promise.resolve({ item: toMalvoItem(key, updated), authorizationUrl: existing.reauthorizeUrl });
    }

    public deleteItem(_session: MalvoSession, itemId: string): Promise<void> {
        const key: string = itemId.toLowerCase();
        this.registered.delete(key);
        this.deleted.add(key);
        return Promise.resolve();
    }

    public getItem(_session: MalvoSession, itemId: string): Promise<MalvoItem | null> {
        const key: string = itemId.toLowerCase();
        const item: StoredMockItem | null = this.resolveItem(key);
        if (item === null || this.isUnavailable(key)) {
            return Promise.resolve(null);
        }
        return Promise.resolve(toMalvoItem(key, item));
    }

    public listAccounts(_session: MalvoSession, itemId: string): Promise<readonly MalvoAccount[]> {
        const item: StoredMockItem | null = this.resolveItem(itemId.toLowerCase());
        if (item === null) {
            return Promise.resolve([]);
        }
        if (item.customAccounts !== null) {
            return Promise.resolve(item.customAccounts);
        }
        const keys: ReadonlySet<string> = new Set<string>(item.accountKeys);
        const accounts: MalvoAccount[] = this.dataset()
            .accounts.filter((account: DatasetAccount): boolean => keys.has(account.key))
            .map((account: DatasetAccount): MalvoAccount => toMockAccount(account));
        return Promise.resolve(accounts);
    }

    public listTransactions(_session: MalvoSession, query: MalvoTransactionQuery): Promise<MalvoTransactionPage> {
        const custom: readonly MalvoTransaction[] | undefined = this.customTransactions.get(query.accountId);
        const source: readonly MalvoTransaction[] = custom ?? this.datasetTransactions(query.accountId);
        const matching: MalvoTransaction[] = source.filter(
            (transaction: MalvoTransaction): boolean => transaction.date >= query.from && transaction.date <= query.to
        );
        return Promise.resolve(paginate(matching, query.cursor));
    }

    private isUnavailable(key: string): boolean {
        return this.deleted.has(key) || this.config.MOCK_MALVO_REVOKED_ITEMS.includes(key);
    }

    private datasetTransactions(accountId: string): MalvoTransaction[] {
        const dataset: SpendingDataset = this.dataset();
        const credit: boolean = dataset.accounts.some(
            (account: DatasetAccount): boolean => account.key === accountId && account.kind === CREDIT_KIND
        );
        return dataset.transactions
            .filter((transaction: DatasetTransaction): boolean => transaction.accountKey === accountId)
            .map((transaction: DatasetTransaction): MalvoTransaction => toMockTransaction(transaction, credit));
    }

    private resolveItem(key: string): StoredMockItem | null {
        const registered: StoredMockItem | undefined = this.registered.get(key);
        if (registered !== undefined) {
            return registered;
        }
        const template: MockTemplate | undefined = DEFAULT_TEMPLATES.get(key);
        if (template === undefined) {
            return null;
        }
        return {
            ...template,
            clientUserId: this.owners.get(key) ?? null,
            customAccounts: null,
            reauthorizeUrl: null,
            reauthorizeStatus: null,
            reauthorizeExecutionStatus: null
        };
    }

    private dataset(): SpendingDataset {
        return this.datasets.build(DateUtil.todayInBrazil());
    }
}

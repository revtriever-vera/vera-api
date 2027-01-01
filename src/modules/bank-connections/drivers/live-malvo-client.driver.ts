import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { z } from 'zod';
import { bankConnectionsConfig } from '../config/bank-connections.config';
import { sanitizeAuthorizationUrl } from '../domain/authorization-url';
import { sanitizeLogoUrl } from '../domain/institution-logo-url';
import { MalvoNotFoundError, MalvoUnavailableError } from '../ports/malvo-client.errors';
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
import {
    MalvoAccountResponse,
    MalvoConnectorResponse,
    MalvoItemResponse,
    MalvoTransactionResponse,
    malvoAccountsPageSchema,
    malvoAuthResponseSchema,
    malvoConnectorsPageSchema,
    malvoItemResponseSchema,
    malvoTransactionsV2PageSchema
} from '../validation/malvo-responses.schemas';
import { MalvoHttp } from './malvo-http';
import { extractAfterCursor, toAccount, toConnector, toTransaction } from './malvo-response.mapper';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

const MAX_PAGES: number = 100;

function queryOf(params: Readonly<Record<string, string>>): string {
    return new URLSearchParams(params).toString();
}

function connectorQueryOf(includeSandbox: boolean, page: number): string {
    const params: Record<string, string> = {
        countries: 'BR',
        types: 'PERSONAL_BANK',
        page: String(page)
    };
    if (includeSandbox) {
        params['sandbox'] = 'true';
    }
    return queryOf(params);
}

function dateOf(value: string | null | undefined): Date | null {
    if (value === null || value === undefined) {
        return null;
    }
    const parsedDate: Date = new Date(value);
    return Number.isNaN(parsedDate.getTime()) ? null : parsedDate;
}

function blankToNull(value: string | null | undefined): string | null {
    const trimmed: string = (value ?? '').trim();
    return trimmed.length === 0 ? null : trimmed;
}

function parsed<T>(schema: z.ZodType<T>, body: unknown): T {
    const result: z.SafeParseReturnType<unknown, T> = schema.safeParse(body);
    if (!result.success) {
        throw new MalvoUnavailableError('format_invalid', null, null);
    }
    return result.data;
}

function toItem(item: MalvoItemResponse): MalvoItem {
    return {
        id: item.id,
        clientUserId: blankToNull(item.clientUserId),
        status: item.status,
        executionStatus: item.executionStatus ?? null,
        connectorName: item.connector?.name ?? null,
        institutionLogoUrl: sanitizeLogoUrl(item.connector?.imageUrl),
        lastUpdatedAt: dateOf(item.lastUpdatedAt),
        consentExpiresAt: dateOf(item.consentExpiresAt)
    };
}

function toItemWithAuthorization(raw: MalvoItemResponse): MalvoItemWithAuthorization {
    return {
        item: toItem(raw),
        authorizationUrl: sanitizeAuthorizationUrl(raw.connector?.oauthUrl)
    };
}

@Injectable()
export class LiveMalvoClientDriver extends MalvoClientPort {
    private readonly http: MalvoHttp;
    private readonly connectorsPath: string;
    private readonly itemPath: string;
    private readonly accountsPath: string;
    private readonly transactionsPath: string;

    public constructor(@Inject(bankConnectionsConfig.KEY) config: ConfigType<typeof bankConnectionsConfig>) {
        super();
        this.http = new MalvoHttp(config.MALVO_BASE_URL, config.MALVO_AUTH_PATH, config.MALVO_HTTP_TIMEOUT_MS);
        this.connectorsPath = config.MALVO_CONNECTORS_PATH;
        this.itemPath = config.MALVO_ITEM_PATH;
        this.accountsPath = config.MALVO_ACCOUNTS_PATH;
        this.transactionsPath = config.MALVO_TRANSACTIONS_PATH;
    }

    public async authenticate(credentials: MalvoCredentialsPlain): Promise<MalvoSession> {
        const body: unknown = await this.http.postAuth(credentials.pair());
        return new MalvoSession(parsed(malvoAuthResponseSchema, body).apiKey);
    }

    public async listConnectors(session: MalvoSession, query: MalvoConnectorsQuery): Promise<readonly MalvoConnector[]> {
        const connectors: MalvoConnector[] = [];
        let page: number = 1;
        let totalPages: number = 1;
        while (page <= totalPages && page <= MAX_PAGES) {
            const body: unknown = await this.http.get(
                `${this.connectorsPath}?${connectorQueryOf(query.includeSandbox, page)}`,
                session.headerValue()
            );
            const parsedPage: z.infer<typeof malvoConnectorsPageSchema> = parsed(malvoConnectorsPageSchema, body);
            connectors.push(...parsedPage.results.map((entry: MalvoConnectorResponse): MalvoConnector => toConnector(entry)));
            totalPages = parsedPage.totalPages ?? 1;
            page += 1;
        }
        return connectors;
    }

    public async createItem(session: MalvoSession, input: MalvoCreateItemInput): Promise<MalvoItemWithAuthorization> {
        const payload: Record<string, unknown> = {
            connectorId: input.connectorId,
            parameters: { cpf: input.cpf.digits() },
            clientUserId: input.clientUserId
        };
        if (input.oauthRedirectUri !== null) {
            payload['oauthRedirectUri'] = input.oauthRedirectUri;
        }
        if (input.webhookUrl !== null) {
            payload['webhookUrl'] = input.webhookUrl;
        }
        const body: unknown = await this.http.post(this.itemPath, session.headerValue(), payload);
        return toItemWithAuthorization(parsed(malvoItemResponseSchema, body));
    }

    public async reauthorizeItem(
        session: MalvoSession,
        itemId: string,
        oauthRedirectUri: string | null
    ): Promise<MalvoItemWithAuthorization> {
        const payload: Record<string, unknown> = { reconsent: true };
        if (oauthRedirectUri !== null) {
            payload['oauthRedirectUri'] = oauthRedirectUri;
        }
        const body: unknown = await this.http.patch(`${this.itemPath}/${encodeURIComponent(itemId)}`, session.headerValue(), payload);
        return toItemWithAuthorization(parsed(malvoItemResponseSchema, body));
    }

    public async deleteItem(session: MalvoSession, itemId: string): Promise<void> {
        try {
            await this.http.delete(`${this.itemPath}/${encodeURIComponent(itemId)}`, session.headerValue());
        } catch (error: unknown) {
            if (error instanceof MalvoNotFoundError) {
                return;
            }
            throw error;
        }
    }

    public async getItem(session: MalvoSession, itemId: string): Promise<MalvoItem | null> {
        try {
            const body: unknown = await this.http.get(`${this.itemPath}/${encodeURIComponent(itemId)}`, session.headerValue());
            return toItem(parsed(malvoItemResponseSchema, body));
        } catch (error: unknown) {
            if (error instanceof MalvoNotFoundError) {
                return null;
            }
            throw error;
        }
    }

    public async listAccounts(session: MalvoSession, itemId: string): Promise<readonly MalvoAccount[]> {
        const accounts: MalvoAccount[] = [];
        let page: number = 1;
        let totalPages: number = 1;
        while (page <= totalPages && page <= MAX_PAGES) {
            const body: unknown = await this.http.get(
                `${this.accountsPath}?${queryOf({ itemId, page: String(page) })}`,
                session.headerValue()
            );
            const parsedPage: z.infer<typeof malvoAccountsPageSchema> = parsed(malvoAccountsPageSchema, body);
            accounts.push(...parsedPage.results.map((entry: MalvoAccountResponse): MalvoAccount => toAccount(entry)));
            totalPages = parsedPage.totalPages ?? 1;
            page += 1;
        }
        return accounts;
    }

    public async listTransactions(session: MalvoSession, query: MalvoTransactionQuery): Promise<MalvoTransactionPage> {
        const params: Record<string, string> = { accountId: query.accountId, dateFrom: query.from, dateTo: query.to };
        if (query.cursor !== null) {
            params['after'] = query.cursor;
        }
        const body: unknown = await this.http.get(`${this.transactionsPath}?${queryOf(params)}`, session.headerValue());
        const page: z.infer<typeof malvoTransactionsV2PageSchema> = parsed(malvoTransactionsV2PageSchema, body);
        const rows: readonly MalvoTransactionResponse[] = page.items ?? page.results ?? [];
        return {
            items: rows.map((item: MalvoTransactionResponse) => toTransaction(item, query.accountId)),
            next: extractAfterCursor(page.next)
        };
    }
}

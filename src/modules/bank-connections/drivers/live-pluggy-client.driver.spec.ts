import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFixture, CLIENT_ID, configOf, Fixture, SENTINEL } from '../../../../test/support/bank-connections-fakes';
import { LivePluggyClientDriver } from './live-pluggy-client.driver';
import { PluggyConnectToken, PluggyCredentialsPlain, PluggySession } from './pluggy-session';

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers });
}

const ITEM_BODY: Record<string, unknown> = {
    id: 'ITEM-1',
    status: 'UPDATED',
    executionStatus: 'SUCCESS',
    connector: { id: 1, name: 'Nubank', imageUrl: 'https://logos.example/connectors/nubank.png' },
    lastUpdatedAt: '2026-10-10T10:00:00.000Z',
    consentExpiresAt: '2027-01-10T10:00:00.000Z',
    ignored: 'x'
};

describe('LivePluggyClientDriver', () => {
    const driver: LivePluggyClientDriver = new LivePluggyClientDriver(
        configOf({ PLUGGY_DRIVER: 'live', PLUGGY_BASE_URL: 'https://pluggy.invalid' })
    );

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('busca o MeuPluggy pelo nome com a sessão autenticada e passa o id exato para a janela', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockImplementation((url: string): Promise<Response> => {
            if (url.endsWith('/auth')) {
                return Promise.resolve(json(200, { apiKey: 'session-sentinel' }));
            }
            if (url.endsWith('/connect_token')) {
                return Promise.resolve(json(200, { accessToken: 'token-sentinel' }));
            }
            return Promise.resolve(
                json(200, {
                    results: [
                        { id: 2, name: 'MeuPluggy Sandbox', isSandbox: true },
                        { id: 91, name: 'MeuPluggy' }
                    ]
                })
            );
        });
        vi.stubGlobal('fetch', fetchMock);
        const fixture: Fixture = buildFixture({ client: driver });
        await fixture.credentialsApplication.save({ clientId: CLIENT_ID, clientSecret: SENTINEL });
        expect(fetchMock).toHaveBeenNthCalledWith(
            2,
            'https://pluggy.invalid/connectors?name=MeuPluggy',
            expect.objectContaining({
                method: 'GET',
                headers: expect.objectContaining({ 'X-API-KEY': 'session-sentinel' })
            })
        );
        await expect(fixture.pluggyConnectApplication.connectToken()).resolves.toMatchObject({ connectorId: 91 });
        expect(JSON.stringify([fixture.logCalls, fixture.metricCalls])).not.toContain('sentinel');
    });

    it.each([
        { status: 200, body: { results: [] }, code: 'connections.connector_disabled' },
        { status: 200, body: { results: [{ id: 3, name: 'MeuPluggy', isSandbox: true }] }, code: 'connections.connector_disabled' },
        { status: 200, body: { results: [{ name: 'MeuPluggy' }] }, code: 'connections.provider_unavailable' },
        { status: 403, body: {}, code: 'connections.provider_unavailable' },
        { status: 503, body: {}, code: 'connections.provider_unavailable' }
    ])(
        'diferencia ausência e falha ao verificar o conector %#',
        async ({ status, body, code }: { status: number; body: unknown; code: string }) => {
            vi.stubGlobal(
                'fetch',
                vi
                    .fn()
                    .mockResolvedValueOnce(json(200, { apiKey: 'session' }))
                    .mockResolvedValueOnce(json(status, body))
            );
            const fixture: Fixture = buildFixture({ client: driver });
            await expect(fixture.credentialsApplication.save({ clientId: CLIENT_ID, clientSecret: SENTINEL })).rejects.toMatchObject({
                code
            });
            expect(fixture.credentials.rows).toHaveLength(0);
        }
    );

    it('autentica com o corpo das credenciais e devolve uma sessão que não mostra a chave', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(json(200, { apiKey: 'jwt-sentinel' }));
        vi.stubGlobal('fetch', fetchMock);

        const session: PluggySession = await driver.authenticate(new PluggyCredentialsPlain('client-id', 'client-secret-123456'));

        expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({
            clientId: 'client-id',
            clientSecret: 'client-secret-123456'
        });
        expect(session.headerValue()).toBe('jwt-sentinel');
        expect(JSON.stringify(session)).not.toContain('jwt-sentinel');
    });

    it('converte 401 em recusa e 5xx em indisponibilidade na autenticação', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(401, {})).mockResolvedValueOnce(json(502, {})));
        const credentials: PluggyCredentialsPlain = new PluggyCredentialsPlain('id', 'secret-123456789012');

        await expect(driver.authenticate(credentials)).rejects.toMatchObject({ name: 'PluggyAuthRejectedError' });
        await expect(driver.authenticate(credentials)).rejects.toMatchObject({ name: 'PluggyUnavailableError', reason: 'server_error' });
    });

    it('rejeita autenticação sem apiKey como formato inválido', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { other: 1 })));

        await expect(driver.authenticate(new PluggyCredentialsPlain('id', 'secret-123456789012'))).rejects.toMatchObject({
            reason: 'format_invalid'
        });
    });

    it('cria o connect token com X-API-KEY, clientUserId, avoidDuplicates e o webhookUrl, sem mostrar o token', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(json(200, { accessToken: 'connect-sentinel' }));
        vi.stubGlobal('fetch', fetchMock);

        const token: PluggyConnectToken = await driver.createConnectToken(new PluggySession('key-1'), {
            clientUserId: 'company-1',
            webhookUrl: 'https://api.vera.example/webhooks/pluggy/abc'
        });

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://pluggy.invalid/connect_token');
        expect(init.method).toBe('POST');
        expect(init.headers).toMatchObject({ 'X-API-KEY': 'key-1', 'content-type': 'application/json' });
        expect(JSON.parse(init.body as string)).toEqual({
            options: { clientUserId: 'company-1', avoidDuplicates: true, webhookUrl: 'https://api.vera.example/webhooks/pluggy/abc' }
        });
        expect(token.reveal()).toBe('connect-sentinel');
        expect(JSON.stringify({ token })).not.toContain('connect-sentinel');
        expect(String(token)).not.toContain('connect-sentinel');
    });

    it('sem URL pública omite o webhookUrl do connect token', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(json(200, { accessToken: 'tok' }));
        vi.stubGlobal('fetch', fetchMock);

        await driver.createConnectToken(new PluggySession('key-1'), { clientUserId: 'company-1', webhookUrl: null });

        expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({
            options: { clientUserId: 'company-1', avoidDuplicates: true }
        });
    });

    it('converte 401 do connect token em recusa, 5xx em indisponibilidade e corpo sem accessToken em formato inválido', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(json(401, {}))
                .mockResolvedValueOnce(json(503, {}))
                .mockResolvedValueOnce(json(200, { token: 'x' }))
        );
        const session: PluggySession = new PluggySession('key-1');
        const request: { clientUserId: string; webhookUrl: null } = { clientUserId: 'c', webhookUrl: null };

        await expect(driver.createConnectToken(session, request)).rejects.toMatchObject({ name: 'PluggyAuthRejectedError' });
        await expect(driver.createConnectToken(session, request)).rejects.toMatchObject({
            name: 'PluggyUnavailableError',
            reason: 'server_error'
        });
        await expect(driver.createConnectToken(session, request)).rejects.toMatchObject({
            name: 'PluggyUnavailableError',
            reason: 'format_invalid'
        });
    });

    it('lê o item com X-API-KEY e normaliza os campos', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(json(200, ITEM_BODY));
        vi.stubGlobal('fetch', fetchMock);

        const item = await driver.getItem(new PluggySession('jwt-1'), 'item 1');

        expect(fetchMock.mock.calls[0]?.[0]).toBe('https://pluggy.invalid/items/item%201');
        expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers).toMatchObject({ 'X-API-KEY': 'jwt-1' });
        expect(item).toEqual({
            id: 'ITEM-1',
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            connectorName: 'Nubank',
            institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
            lastUpdatedAt: new Date('2026-10-10T10:00:00.000Z'),
            consentExpiresAt: new Date('2027-01-10T10:00:00.000Z')
        });
    });

    it.each(['javascript:alert(1)', 'data:image/png;base64,AAAA', 'http://logos.example/a.png'])(
        'descarta a logo do conector %s',
        async (imageUrl: string) => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { ...ITEM_BODY, connector: { name: 'Nubank', imageUrl } })));

            const item = await driver.getItem(new PluggySession('jwt-1'), 'item-1');

            expect(item?.institutionLogoUrl).toBeNull();
            expect(item?.connectorName).toBe('Nubank');
        }
    );

    it('aceita item sem conector e datas ausentes ou inválidas', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(json(200, { id: 'i', status: 'UPDATING' }))
                .mockResolvedValueOnce(json(200, { id: 'i', status: 'UPDATING', lastUpdatedAt: 'não é data', consentExpiresAt: null }))
        );

        expect(await driver.getItem(new PluggySession('k'), 'i')).toMatchObject({
            connectorName: null,
            lastUpdatedAt: null,
            consentExpiresAt: null
        });
        expect(await driver.getItem(new PluggySession('k'), 'i')).toMatchObject({ lastUpdatedAt: null, consentExpiresAt: null });
    });

    it('devolve nulo no 404 e repassa 429 com o Retry-After', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(json(404, {}))
                .mockResolvedValueOnce(json(429, {}, { 'retry-after': '60' }))
        );

        expect(await driver.getItem(new PluggySession('k'), 'i')).toBeNull();
        await expect(driver.getItem(new PluggySession('k'), 'i')).rejects.toMatchObject({
            name: 'PluggyUnavailableError',
            retryAfterSeconds: 60
        });
    });

    it('rejeita item com corpo fora do formato', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { id: 1 })));

        await expect(driver.getItem(new PluggySession('k'), 'i')).rejects.toMatchObject({ reason: 'format_invalid' });
    });

    it('percorre as páginas de contas e normaliza os campos', async () => {
        const account = (id: string): Record<string, unknown> => ({
            id,
            type: 'BANK',
            subtype: 'CHECKING_ACCOUNT',
            name: 'Conta',
            marketingName: 'Conta Marketing',
            number: '12345-6',
            currencyCode: 'BRL',
            ignored: true
        });
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(json(200, { results: [account('a1')], page: 1, totalPages: 2 }))
            .mockResolvedValueOnce(
                json(200, { results: [{ ...account('a2'), subtype: null, marketingName: null }], page: 2, totalPages: 2 })
            );
        vi.stubGlobal('fetch', fetchMock);

        const accounts = await driver.listAccounts(new PluggySession('k'), 'ITEM-1');

        expect(accounts.map((entry) => entry.id)).toEqual(['a1', 'a2']);
        expect(accounts[0]).toMatchObject({ marketingName: 'Conta Marketing', number: '12345-6' });
        expect(accounts[1]).toMatchObject({ subtype: null, marketingName: null });
        expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://pluggy.invalid/accounts?itemId=ITEM-1&page=1');
        expect((fetchMock.mock.calls[1] as [string])[0]).toContain('page=2');
    });

    it('sem totalPages lê só a primeira página de contas e rejeita corpo fora do formato', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { results: [] })));
        expect(await driver.listAccounts(new PluggySession('k'), 'i')).toEqual([]);

        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { results: [{ id: 1 }] })));
        await expect(driver.listAccounts(new PluggySession('k'), 'i')).rejects.toMatchObject({ reason: 'format_invalid' });
    });

    const TRANSACTION_BODY: Record<string, unknown> = {
        id: 'tx-1',
        date: '2026-10-05T03:00:00.000Z',
        description: 'Pix enviado',
        descriptionRaw: 'PIX ENVIADO RAW',
        amount: -10.5,
        currencyCode: 'BRL',
        amountInAccountCurrency: null,
        status: 'POSTED',
        categoryId: '05000000',
        paymentData: {
            payer: null,
            receiver: { name: 'Maria', documentNumber: { type: 'CPF', value: '000.000.001-91' } }
        },
        merchant: { name: 'Loja', businessName: 'Loja LTDA', cnpj: '00000000000191' },
        creditCardMetadata: { installmentNumber: 2, totalInstallments: 3 }
    };

    it('lê a página v2 com cursor e mapeia pagamento, estabelecimento e parcelas', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(json(200, { items: [TRANSACTION_BODY], next: 'cursor-2' }));
        vi.stubGlobal('fetch', fetchMock);

        const page = await driver.listTransactions(new PluggySession('k'), {
            accountId: 'acc-1',
            from: '2026-10-01',
            to: '2026-10-10',
            cursor: 'cursor-1'
        });

        expect(page.next).toBe('cursor-2');
        expect(page.items[0]).toMatchObject({
            id: 'tx-1',
            accountId: 'acc-1',
            descriptionRaw: 'PIX ENVIADO RAW',
            amount: -10.5,
            paymentData: { payer: null, receiver: { name: 'Maria', documentNumber: '000.000.001-91' } },
            merchant: { name: 'Loja', businessName: 'Loja LTDA', cnpj: '00000000000191' },
            installmentNumber: 2,
            installmentTotal: 3
        });
        const url: URL = new URL((fetchMock.mock.calls[0] as [string])[0]);
        expect(url.pathname).toBe('/v2/transactions');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            accountId: 'acc-1',
            dateFrom: '2026-10-01',
            dateTo: '2026-10-10',
            after: 'cursor-1'
        });
    });

    it('aceita results no lugar de items na v2, preenche os padrões e omite o cursor da primeira página', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValue(json(200, { results: [{ id: 'tx-2', date: '2026-10-05', description: 'X', amount: 1 }] }));
        vi.stubGlobal('fetch', fetchMock);

        const page = await driver.listTransactions(new PluggySession('k'), {
            accountId: 'acc-1',
            from: '2026-10-01',
            to: '2026-10-10',
            cursor: null
        });

        expect(page).toEqual({
            items: [
                {
                    id: 'tx-2',
                    accountId: 'acc-1',
                    date: '2026-10-05',
                    description: 'X',
                    descriptionRaw: null,
                    amount: 1,
                    currencyCode: 'BRL',
                    amountInAccountCurrency: null,
                    status: 'POSTED',
                    categoryId: null,
                    paymentData: null,
                    merchant: null,
                    installmentNumber: null,
                    installmentTotal: null
                }
            ],
            next: null
        });
        expect(new URL((fetchMock.mock.calls[0] as [string])[0]).searchParams.has('after')).toBe(false);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, {})));
        expect((await driver.listTransactions(new PluggySession('k'), { accountId: 'a', from: 'x', to: 'y', cursor: null })).items).toEqual(
            []
        );
    });

    it('usa o endpoint antigo por página quando configurado', async () => {
        const legacy: LivePluggyClientDriver = new LivePluggyClientDriver(
            configOf({ PLUGGY_BASE_URL: 'https://pluggy.invalid', PLUGGY_TRANSACTIONS_API: 'legacy' })
        );
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(json(200, { results: [TRANSACTION_BODY], page: 1, totalPages: 2 }))
            .mockResolvedValueOnce(json(200, { results: [], page: 2, totalPages: 2 }));
        vi.stubGlobal('fetch', fetchMock);
        const query = { accountId: 'acc-1', from: '2026-10-01', to: '2026-10-10' };

        const first = await legacy.listTransactions(new PluggySession('k'), { ...query, cursor: null });
        const second = await legacy.listTransactions(new PluggySession('k'), { ...query, cursor: first.next });

        expect(first.next).toBe('2');
        expect(second.next).toBeNull();
        const url: URL = new URL((fetchMock.mock.calls[0] as [string])[0]);
        expect(url.pathname).toBe('/transactions');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            accountId: 'acc-1',
            from: '2026-10-01',
            to: '2026-10-10',
            page: '1',
            pageSize: '500'
        });
        expect(new URL((fetchMock.mock.calls[1] as [string])[0]).searchParams.get('page')).toBe('2');
    });

    it('propaga o 429 das leituras com o atraso informado', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(429, {}, { 'retry-after': '30' })));

        await expect(
            driver.listTransactions(new PluggySession('k'), { accountId: 'a', from: 'x', to: 'y', cursor: null })
        ).rejects.toMatchObject({ reason: 'rate_limited', retryAfterSeconds: 30 });
    });

    it('usa os caminhos configurados', async () => {
        const custom: LivePluggyClientDriver = new LivePluggyClientDriver(
            configOf({ PLUGGY_BASE_URL: 'https://pluggy.invalid', PLUGGY_AUTH_PATH: '/v9/auth', PLUGGY_ITEM_PATH: '/v9/items' })
        );
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockImplementation(() => Promise.resolve(json(200, { apiKey: 'k', ...ITEM_BODY })));
        vi.stubGlobal('fetch', fetchMock);

        await custom.authenticate(new PluggyCredentialsPlain('id', 'secret-123456789012'));
        await custom.getItem(new PluggySession('k'), 'x');

        expect(fetchMock.mock.calls.map((call: unknown[]) => call[0])).toEqual([
            'https://pluggy.invalid/v9/auth',
            'https://pluggy.invalid/v9/items/x'
        ]);
    });
});

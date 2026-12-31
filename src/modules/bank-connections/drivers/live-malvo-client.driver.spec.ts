import { afterEach, describe, expect, it, vi } from 'vitest';
import { BankConnectionsSettings, parseBankConnectionsConfig } from '../config/bank-connections.config';
import { TaxpayerCpf } from '../domain/cpf';
import { LiveMalvoClientDriver } from './live-malvo-client.driver';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), { status, headers });
}

function liveConfig(overrides: NodeJS.ProcessEnv = {}): BankConnectionsSettings {
    return parseBankConnectionsConfig({
        MALVO_DRIVER: 'live',
        MALVO_CLIENT_ID: 'client-id',
        MALVO_CLIENT_SECRET: 'client-secret',
        MALVO_WEBHOOK_SECRET: 'whsec_test',
        MALVO_BASE_URL: 'https://malvo.invalid',
        ...overrides
    });
}

const ITEM_BODY: Record<string, unknown> = {
    id: 'ITEM-1',
    clientUserId: 'conn-1',
    status: 'UPDATED',
    executionStatus: 'SUCCESS',
    connector: { id: 7, name: 'Nubank', imageUrl: 'https://logos.example/connectors/nubank.png' },
    lastUpdatedAt: '2026-10-10T10:00:00.000Z',
    consentExpiresAt: '2027-01-10T10:00:00.000Z',
    ignored: 'x'
};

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

describe('LiveMalvoClientDriver', () => {
    const driver: LiveMalvoClientDriver = new LiveMalvoClientDriver(liveConfig());

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('autentica com o corpo das credenciais e devolve uma sessão que não mostra a chave', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(json(200, { apiKey: 'jwt-sentinel' }));
        vi.stubGlobal('fetch', fetchMock);

        const session: MalvoSession = await driver.authenticate(new MalvoCredentialsPlain('client-id', 'client-secret-123456'));

        expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({
            clientId: 'client-id',
            clientSecret: 'client-secret-123456'
        });
        expect(session.headerValue()).toBe('jwt-sentinel');
        expect(JSON.stringify(session)).not.toContain('jwt-sentinel');
    });

    it('converte 401 em recusa e 5xx em indisponibilidade na autenticação', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(401, {})).mockResolvedValueOnce(json(502, {})));
        const credentials: MalvoCredentialsPlain = new MalvoCredentialsPlain('id', 'secret-123456789012');

        await expect(driver.authenticate(credentials)).rejects.toMatchObject({ name: 'MalvoAuthRejectedError' });
        await expect(driver.authenticate(credentials)).rejects.toMatchObject({ name: 'MalvoUnavailableError', reason: 'server_error' });
    });

    it('rejeita autenticação sem apiKey como formato inválido', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { other: 1 })));

        await expect(driver.authenticate(new MalvoCredentialsPlain('id', 'secret-123456789012'))).rejects.toMatchObject({
            reason: 'format_invalid'
        });
    });

    it('lê o item com X-API-KEY e normaliza os campos incluindo clientUserId', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(json(200, ITEM_BODY));
        vi.stubGlobal('fetch', fetchMock);

        const item = await driver.getItem(new MalvoSession('jwt-1'), 'item 1');

        expect(fetchMock.mock.calls[0]?.[0]).toBe('https://malvo.invalid/items/item%201');
        expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers).toMatchObject({ 'X-API-KEY': 'jwt-1' });
        expect(item).toEqual({
            id: 'ITEM-1',
            clientUserId: 'conn-1',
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

            const item = await driver.getItem(new MalvoSession('jwt-1'), 'item-1');

            expect(item?.institutionLogoUrl).toBeNull();
            expect(item?.connectorName).toBe('Nubank');
        }
    );

    it('normaliza clientUserId em branco ou ausente como null e aceita datas ausentes ou inválidas', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(json(200, { id: 'i', status: 'CREATING', clientUserId: '   ' }))
                .mockResolvedValueOnce(json(200, { id: 'i', status: 'UPDATING', lastUpdatedAt: 'não é data', consentExpiresAt: null }))
        );

        expect(await driver.getItem(new MalvoSession('k'), 'i')).toMatchObject({
            clientUserId: null,
            connectorName: null,
            lastUpdatedAt: null,
            consentExpiresAt: null
        });
        expect(await driver.getItem(new MalvoSession('k'), 'i')).toMatchObject({
            clientUserId: null,
            lastUpdatedAt: null,
            consentExpiresAt: null
        });
    });

    it('devolve nulo só no 404, trata 403 como falha de autenticação e repassa 429 com o Retry-After', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(json(404, {}))
                .mockResolvedValueOnce(json(403, {}))
                .mockResolvedValueOnce(json(429, {}, { 'retry-after': '60' }))
        );

        expect(await driver.getItem(new MalvoSession('k'), 'i')).toBeNull();
        await expect(driver.getItem(new MalvoSession('k'), 'i')).rejects.toMatchObject({ name: 'MalvoAuthRejectedError' });
        await expect(driver.getItem(new MalvoSession('k'), 'i')).rejects.toMatchObject({
            name: 'MalvoUnavailableError',
            retryAfterSeconds: 60
        });
    });

    it('rejeita item com corpo fora do formato', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { id: 1 })));

        await expect(driver.getItem(new MalvoSession('k'), 'i')).rejects.toMatchObject({ reason: 'format_invalid' });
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

        const accounts = await driver.listAccounts(new MalvoSession('k'), 'ITEM-1');

        expect(accounts.map((entry) => entry.id)).toEqual(['a1', 'a2']);
        expect(accounts[0]).toMatchObject({ marketingName: 'Conta Marketing', number: '12345-6' });
        expect(accounts[1]).toMatchObject({ subtype: null, marketingName: null });
        expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://malvo.invalid/accounts?itemId=ITEM-1&page=1');
        expect((fetchMock.mock.calls[1] as [string])[0]).toContain('page=2');
    });

    it('sem totalPages lê só a primeira página de contas e rejeita corpo fora do formato', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { results: [] })));
        expect(await driver.listAccounts(new MalvoSession('k'), 'i')).toEqual([]);

        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { results: [{ id: 1 }] })));
        await expect(driver.listAccounts(new MalvoSession('k'), 'i')).rejects.toMatchObject({ reason: 'format_invalid' });
    });

    it.each([
        ['?accountId=acc-1&after=cursor-2', 'cursor-2'],
        ['/v2/transactions?accountId=acc-1&after=cursor-3', 'cursor-3'],
        ['https://api.malvo.io/v2/transactions?accountId=acc-1&dateFrom=2026-10-01&after=cursor-4', 'cursor-4']
    ])('extrai só o parâmetro after de next=%s e envia apenas o cursor em after', async (rawNext, expectedCursor) => {
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(json(200, { results: [TRANSACTION_BODY], next: rawNext }))
            .mockResolvedValueOnce(json(200, { results: [], next: null }));
        vi.stubGlobal('fetch', fetchMock);

        const first = await driver.listTransactions(new MalvoSession('k'), {
            accountId: 'acc-1',
            from: '2026-10-01',
            to: '2026-10-10',
            cursor: null
        });
        const second = await driver.listTransactions(new MalvoSession('k'), {
            accountId: 'acc-1',
            from: '2026-10-01',
            to: '2026-10-10',
            cursor: first.next
        });

        expect(first.next).toBe(expectedCursor);
        expect(second.next).toBeNull();
        expect(first.items[0]).toMatchObject({
            id: 'tx-1',
            accountId: 'acc-1',
            descriptionRaw: 'PIX ENVIADO RAW',
            amount: -10.5,
            paymentData: { payer: null, receiver: { name: 'Maria', documentNumber: '000.000.001-91' } },
            merchant: { name: 'Loja', businessName: 'Loja LTDA', cnpj: '00000000000191' },
            installmentNumber: 2,
            installmentTotal: 3
        });
        const firstUrl: URL = new URL((fetchMock.mock.calls[0] as [string])[0]);
        expect(firstUrl.pathname).toBe('/v2/transactions');
        expect(firstUrl.searchParams.has('after')).toBe(false);
        const secondUrl: URL = new URL((fetchMock.mock.calls[1] as [string])[0]);
        expect(Object.fromEntries(secondUrl.searchParams)).toEqual({
            accountId: 'acc-1',
            dateFrom: '2026-10-01',
            dateTo: '2026-10-10',
            after: expectedCursor
        });
    });

    it.each([
        '?accountId=acc-1',
        'https://api.malvo.io/v2/transactions?accountId=acc-1',
        '?accountId=acc-1&after=',
        '?accountId=acc-1&after=%20',
        'cursor-solto-sem-after',
        '',
        'http://[invalido'
    ])('rejeita next=%s sem parâmetro after válido como format_invalid', async (badNext) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(200, { results: [TRANSACTION_BODY], next: badNext })));

        await expect(
            driver.listTransactions(new MalvoSession('k'), { accountId: 'acc-1', from: '2026-10-01', to: '2026-10-10', cursor: null })
        ).rejects.toMatchObject({ name: 'MalvoUnavailableError', reason: 'format_invalid' });
    });

    it('aceita items ou results na v2, preenche os padrões e tolera página vazia', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(json(200, { items: [{ id: 'tx-2', date: '2026-10-05', description: 'X', amount: 1 }] }))
                .mockResolvedValueOnce(json(200, {}))
        );

        const first = await driver.listTransactions(new MalvoSession('k'), {
            accountId: 'acc-1',
            from: '2026-10-01',
            to: '2026-10-10',
            cursor: null
        });

        expect(first).toEqual({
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
        expect((await driver.listTransactions(new MalvoSession('k'), { accountId: 'a', from: 'x', to: 'y', cursor: null })).items).toEqual(
            []
        );
    });

    it('propaga o 429 das leituras com o atraso informado', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(429, {}, { 'retry-after': '30' })));

        await expect(
            driver.listTransactions(new MalvoSession('k'), { accountId: 'a', from: 'x', to: 'y', cursor: null })
        ).rejects.toMatchObject({ reason: 'rate_limited', retryAfterSeconds: 30 });
    });

    it('lista conectores paginados com credenciais normalizadas, sem exigir isOpenFinance e só enviando sandbox quando ligado', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(
                json(200, {
                    results: [
                        {
                            id: 612,
                            name: 'Nubank',
                            imageUrl: 'https://logos.example/nubank.png',
                            country: 'BR',
                            type: 'PERSONAL_BANK',
                            isOpenFinance: true,
                            credentials: [{ name: 'cpf', label: 'CPF' }],
                            isSandbox: false,
                            health: { status: 'ONLINE' }
                        }
                    ],
                    page: 1,
                    totalPages: 2
                })
            )
            .mockResolvedValueOnce(
                json(200, {
                    results: [
                        {
                            id: 10,
                            name: 'Itaú Sandbox',
                            imageUrl: 'http://inseguro.example/logo.png',
                            country: 'BR',
                            type: 'PERSONAL_BANK',
                            isOpenFinance: false,
                            credentials: [{ name: ' CPF ' }],
                            isSandbox: true,
                            health: null
                        },
                        {
                            id: 0,
                            name: 'Malvo Bank',
                            imageUrl: null,
                            country: 'BR',
                            type: 'PERSONAL_BANK',
                            isOpenFinance: false,
                            credentials: [{ name: 'user' }, { name: 'password' }],
                            isSandbox: true,
                            health: null
                        }
                    ],
                    page: 2,
                    totalPages: 2
                })
            )
            .mockResolvedValueOnce(json(200, { results: [] }));
        vi.stubGlobal('fetch', fetchMock);

        const withSandbox = await driver.listConnectors(new MalvoSession('k'), { includeSandbox: true });
        await driver.listConnectors(new MalvoSession('k'), { includeSandbox: false });

        expect(withSandbox).toEqual([
            {
                id: 612,
                name: 'Nubank',
                institutionLogoUrl: 'https://logos.example/nubank.png',
                country: 'BR',
                type: 'PERSONAL_BANK',
                credentialNames: ['cpf'],
                isSandbox: false,
                healthStatus: 'ONLINE'
            },
            {
                id: 10,
                name: 'Itaú Sandbox',
                institutionLogoUrl: null,
                country: 'BR',
                type: 'PERSONAL_BANK',
                credentialNames: ['cpf'],
                isSandbox: true,
                healthStatus: null
            },
            {
                id: 0,
                name: 'Malvo Bank',
                institutionLogoUrl: null,
                country: 'BR',
                type: 'PERSONAL_BANK',
                credentialNames: ['user', 'password'],
                isSandbox: true,
                healthStatus: null
            }
        ]);
        const firstUrl: URL = new URL((fetchMock.mock.calls[0] as [string])[0]);
        expect(Object.fromEntries(firstUrl.searchParams)).toEqual({
            countries: 'BR',
            types: 'PERSONAL_BANK',
            page: '1',
            sandbox: 'true'
        });
        expect(firstUrl.searchParams.has('isOpenFinance')).toBe(false);
        const thirdUrl: URL = new URL((fetchMock.mock.calls[2] as [string])[0]);
        expect(thirdUrl.searchParams.has('sandbox')).toBe(false);
        expect(thirdUrl.searchParams.has('isOpenFinance')).toBe(false);
    });

    it('cria Item sem avoidDuplicates, inclui oauthRedirectUri e webhookUrl só quando informados e devolve authorizationUrl sanitizada', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(
                json(201, {
                    ...ITEM_BODY,
                    status: 'CREATING',
                    connector: { name: 'Nubank', imageUrl: 'https://logos.example/nubank.png', oauthUrl: 'https://bank.example/auth?x=1' }
                })
            )
            .mockResolvedValueOnce(
                json(201, {
                    ...ITEM_BODY,
                    status: 'CREATING',
                    connector: { name: 'Nubank', imageUrl: null, oauthUrl: 'javascript:alert(1)' }
                })
            );
        vi.stubGlobal('fetch', fetchMock);
        const cpf: TaxpayerCpf = TaxpayerCpf.parse('529.982.247-25');

        const withRedirect = await driver.createItem(new MalvoSession('jwt-1'), {
            connectorId: 612,
            cpf,
            clientUserId: 'conn-1',
            oauthRedirectUri: 'https://app.vera.example/bank-return?connection=conn-1',
            webhookUrl: 'https://api.vera.example/webhooks/malvo'
        });
        const withoutRedirect = await driver.createItem(new MalvoSession('jwt-1'), {
            connectorId: 7,
            cpf,
            clientUserId: 'conn-2',
            oauthRedirectUri: null,
            webhookUrl: null
        });

        expect(withRedirect.authorizationUrl).toBe('https://bank.example/auth?x=1');
        expect(withRedirect.item.clientUserId).toBe('conn-1');
        expect(withoutRedirect.authorizationUrl).toBeNull();
        const firstBody: Record<string, unknown> = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
        expect(firstBody).toEqual({
            connectorId: 612,
            parameters: { cpf: '52998224725' },
            clientUserId: 'conn-1',
            oauthRedirectUri: 'https://app.vera.example/bank-return?connection=conn-1',
            webhookUrl: 'https://api.vera.example/webhooks/malvo'
        });
        expect('avoidDuplicates' in firstBody).toBe(false);
        const secondBody: Record<string, unknown> = JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string);
        expect(secondBody).toEqual({
            connectorId: 7,
            parameters: { cpf: '52998224725' },
            clientUserId: 'conn-2'
        });
        expect('oauthRedirectUri' in secondBody).toBe(false);
        expect('webhookUrl' in secondBody).toBe(false);
        expect('avoidDuplicates' in secondBody).toBe(false);
    });

    it('renova o mesmo Item por PATCH com reconsent=true e exclui Item tratando 404 como concluído', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(
                json(200, {
                    ...ITEM_BODY,
                    status: 'LOGIN_IN_PROGRESS',
                    connector: { name: 'Nubank', oauthUrl: 'https://bank.example/reauth?t=2' }
                })
            )
            .mockResolvedValueOnce(new Response(null, { status: 204 }))
            .mockResolvedValueOnce(json(404, {}));
        vi.stubGlobal('fetch', fetchMock);

        const renewed = await driver.reauthorizeItem(
            new MalvoSession('jwt-1'),
            'ITEM-1',
            'https://app.vera.example/bank-return?connection=conn-1'
        );
        await expect(driver.deleteItem(new MalvoSession('jwt-1'), 'ITEM-1')).resolves.toBeUndefined();
        await expect(driver.deleteItem(new MalvoSession('jwt-1'), 'ITEM-1')).resolves.toBeUndefined();

        expect(renewed.authorizationUrl).toBe('https://bank.example/reauth?t=2');
        expect(renewed.item.id).toBe('ITEM-1');
        expect((fetchMock.mock.calls[0] as [string, RequestInit])[0]).toBe('https://malvo.invalid/items/ITEM-1');
        expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].method).toBe('PATCH');
        expect(JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)).toEqual({
            reconsent: true,
            oauthRedirectUri: 'https://app.vera.example/bank-return?connection=conn-1'
        });
        expect((fetchMock.mock.calls[1] as [string, RequestInit])[1].method).toBe('DELETE');
    });

    it('usa os caminhos configurados', async () => {
        const custom: LiveMalvoClientDriver = new LiveMalvoClientDriver(
            liveConfig({ MALVO_AUTH_PATH: '/v9/auth', MALVO_ITEM_PATH: '/v9/items' })
        );
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockImplementation(() => Promise.resolve(json(200, { apiKey: 'k', ...ITEM_BODY })));
        vi.stubGlobal('fetch', fetchMock);

        await custom.authenticate(new MalvoCredentialsPlain('id', 'secret-123456789012'));
        await custom.getItem(new MalvoSession('k'), 'x');

        expect(fetchMock.mock.calls.map((call: unknown[]) => call[0])).toEqual([
            'https://malvo.invalid/v9/auth',
            'https://malvo.invalid/v9/items/x'
        ]);
    });
});

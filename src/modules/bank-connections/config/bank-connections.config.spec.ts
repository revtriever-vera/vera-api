import { describe, expect, it } from 'vitest';
import { parseBankConnectionsConfig } from './bank-connections.config';

const LIVE_SECRETS: NodeJS.ProcessEnv = {
    MALVO_DRIVER: 'live',
    MALVO_CLIENT_ID: 'client-id-sentinel',
    MALVO_CLIENT_SECRET: 'client-secret-sentinel',
    MALVO_WEBHOOK_SECRET: 'whsec_sentinel'
};

describe('parseBankConnectionsConfig', () => {
    it('usa mock, a base da Malvo e o timeout padrão no ambiente local', () => {
        expect(parseBankConnectionsConfig({ IS_LOCAL: 'true' })).toEqual({
            MALVO_DRIVER: 'mock',
            MALVO_ENABLED: true,
            MALVO_CLIENT_ID: null,
            MALVO_CLIENT_SECRET: null,
            MALVO_WEBHOOK_SECRET: null,
            MALVO_WEBHOOK_BASE_URL: null,
            MALVO_BASE_URL: 'https://api.malvo.io',
            APP_URL: 'http://localhost:5173',
            MALVO_HTTP_TIMEOUT_MS: 10_000,
            MALVO_AUTH_PATH: '/auth',
            MALVO_CONNECTORS_PATH: '/connectors',
            MALVO_ITEM_PATH: '/items',
            MALVO_ACCOUNTS_PATH: '/accounts',
            MALVO_TRANSACTIONS_PATH: '/v2/transactions',
            MALVO_INCLUDE_SANDBOX: false,
            MALVO_SYNC_JOBS_PER_MINUTE: 30,
            MALVO_SYNC_SPACING_MS: 2000,
            MALVO_INITIAL_HISTORY_DAYS: 365,
            MALVO_SHIFT_INSTALLMENT_DATES: false,
            MOCK_MALVO_FORCE_401: false,
            MOCK_MALVO_REVOKED_ITEMS: []
        });
    });

    it('aceita off no ambiente local sem credenciais', () => {
        const settings = parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_DRIVER: 'off' });

        expect(settings.MALVO_DRIVER).toBe('off');
        expect(settings.MALVO_ENABLED).toBe(false);
    });

    it('fora do local, ausente vira off e mock é recusado', () => {
        expect(parseBankConnectionsConfig({})).toMatchObject({ MALVO_DRIVER: 'off', MALVO_ENABLED: false });
        expect(parseBankConnectionsConfig({ IS_LOCAL: 'false' })).toMatchObject({ MALVO_DRIVER: 'off', MALVO_ENABLED: false });
        expect(parseBankConnectionsConfig({ IS_LOCAL: 'false', MALVO_DRIVER: 'off' })).toMatchObject({
            MALVO_DRIVER: 'off',
            MALVO_ENABLED: false
        });
        expect(() => parseBankConnectionsConfig({ MALVO_DRIVER: 'mock' })).toThrow(/MALVO_DRIVER/);
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'false', MALVO_DRIVER: 'mock' })).toThrow(/MALVO_DRIVER/);
    });

    it('em live exige MALVO_CLIENT_ID, MALVO_CLIENT_SECRET e MALVO_WEBHOOK_SECRET citando só a variável', () => {
        const missingCases: [string, NodeJS.ProcessEnv][] = [
            ['MALVO_CLIENT_ID', { ...LIVE_SECRETS, MALVO_CLIENT_ID: '' }],
            ['MALVO_CLIENT_SECRET', { ...LIVE_SECRETS, MALVO_CLIENT_SECRET: '  ' }],
            ['MALVO_WEBHOOK_SECRET', { ...LIVE_SECRETS, MALVO_WEBHOOK_SECRET: undefined }]
        ];

        for (const [missingVar, env] of missingCases) {
            let caught: Error | null = null;
            try {
                parseBankConnectionsConfig(env);
            } catch (error: unknown) {
                caught = error as Error;
            }
            expect(caught).toBeInstanceOf(Error);
            expect(caught?.message).toContain(missingVar);
            expect(caught?.message).not.toContain('sentinel');
        }
    });

    it('em live sem nenhuma chave cita todas as três variáveis', () => {
        let caught: Error | null = null;
        try {
            parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_DRIVER: 'live' });
        } catch (error: unknown) {
            caught = error as Error;
        }

        expect(caught?.message).toContain('MALVO_CLIENT_ID');
        expect(caught?.message).toContain('MALVO_CLIENT_SECRET');
        expect(caught?.message).toContain('MALVO_WEBHOOK_SECRET');
    });

    it('trata variáveis em branco como ausentes', () => {
        const settings = parseBankConnectionsConfig({
            IS_LOCAL: 'true',
            MALVO_DRIVER: '',
            MALVO_BASE_URL: ' ',
            MALVO_HTTP_TIMEOUT_MS: '',
            MOCK_MALVO_REVOKED_ITEMS: ''
        });

        expect(settings).toMatchObject({ MALVO_DRIVER: 'mock', MALVO_BASE_URL: 'https://api.malvo.io', MALVO_HTTP_TIMEOUT_MS: 10_000 });
    });

    it('lê os valores informados em live, tira a barra final da base e normaliza os itens revogados', () => {
        const settings = parseBankConnectionsConfig({
            ...LIVE_SECRETS,
            MALVO_BASE_URL: 'https://malvo.example/',
            MALVO_WEBHOOK_BASE_URL: 'https://api.vera.example/',
            APP_URL: 'https://app.example.com/',
            MALVO_HTTP_TIMEOUT_MS: '2500',
            MALVO_AUTH_PATH: '/v2/auth',
            MALVO_CONNECTORS_PATH: '/v2/connectors',
            MALVO_ITEM_PATH: '/v2/items',
            MALVO_ACCOUNTS_PATH: '/v2/accounts',
            MALVO_TRANSACTIONS_PATH: '/v3/transactions',
            MALVO_INCLUDE_SANDBOX: 'true',
            MALVO_SYNC_JOBS_PER_MINUTE: '12',
            MALVO_SYNC_SPACING_MS: '0',
            MALVO_INITIAL_HISTORY_DAYS: '90',
            MALVO_SHIFT_INSTALLMENT_DATES: 'true',
            MOCK_MALVO_FORCE_401: 'true',
            MOCK_MALVO_REVOKED_ITEMS: ' AAA , bbb ,,'
        });

        expect(settings).toEqual({
            MALVO_DRIVER: 'live',
            MALVO_ENABLED: true,
            MALVO_CLIENT_ID: 'client-id-sentinel',
            MALVO_CLIENT_SECRET: 'client-secret-sentinel',
            MALVO_WEBHOOK_SECRET: 'whsec_sentinel',
            MALVO_WEBHOOK_BASE_URL: 'https://api.vera.example',
            MALVO_BASE_URL: 'https://malvo.example',
            APP_URL: 'https://app.example.com',
            MALVO_HTTP_TIMEOUT_MS: 2500,
            MALVO_AUTH_PATH: '/v2/auth',
            MALVO_CONNECTORS_PATH: '/v2/connectors',
            MALVO_ITEM_PATH: '/v2/items',
            MALVO_ACCOUNTS_PATH: '/v2/accounts',
            MALVO_TRANSACTIONS_PATH: '/v3/transactions',
            MALVO_INCLUDE_SANDBOX: true,
            MALVO_SYNC_JOBS_PER_MINUTE: 12,
            MALVO_SYNC_SPACING_MS: 0,
            MALVO_INITIAL_HISTORY_DAYS: 90,
            MALVO_SHIFT_INSTALLMENT_DATES: true,
            MOCK_MALVO_FORCE_401: true,
            MOCK_MALVO_REVOKED_ITEMS: ['aaa', 'bbb']
        });
    });

    it('recusa driver, url, timeout e caminho inválidos', () => {
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_DRIVER: 'sandbox' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_BASE_URL: 'not a url' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_HTTP_TIMEOUT_MS: '0' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_AUTH_PATH: 'auth' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_WEBHOOK_BASE_URL: 'http://api.vera.example' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_WEBHOOK_BASE_URL: 'https://localhost:3333' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_WEBHOOK_BASE_URL: 'https://sub.localhost' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_WEBHOOK_BASE_URL: 'https://u:p@api.vera.example' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_WEBHOOK_BASE_URL: 'not-a-url' })).toThrow();
        expect(parseBankConnectionsConfig({ IS_LOCAL: 'true', MALVO_WEBHOOK_BASE_URL: '   ' }).MALVO_WEBHOOK_BASE_URL).toBeNull();
    });

    it.each([
        ['https://malvo.example///', 'https://malvo.example'],
        ['https://malvo.example/v1/', 'https://malvo.example/v1'],
        ['https://malvo.example', 'https://malvo.example']
    ])('tira só as barras finais de %s', (base: string, expected: string) => {
        expect(parseBankConnectionsConfig({ ...LIVE_SECRETS, MALVO_BASE_URL: base }).MALVO_BASE_URL).toBe(expected);
    });
});

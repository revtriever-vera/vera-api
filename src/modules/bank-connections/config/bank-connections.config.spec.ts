import { describe, expect, it } from 'vitest';
import { parseBankConnectionsConfig } from './bank-connections.config';

describe('parseBankConnectionsConfig', () => {
    it('usa mock, a base oficial e o timeout padrão no ambiente local', () => {
        expect(parseBankConnectionsConfig({ IS_LOCAL: 'true' })).toEqual({
            PLUGGY_DRIVER: 'mock',
            PLUGGY_BASE_URL: 'https://api.pluggy.ai',
            PLUGGY_HTTP_TIMEOUT_MS: 10_000,
            PLUGGY_AUTH_PATH: '/auth',
            PLUGGY_ITEM_PATH: '/items',
            PLUGGY_CONNECT_TOKEN_PATH: '/connect_token',
            PLUGGY_CONNECTORS_PATH: '/connectors',
            PLUGGY_WEBHOOK_BASE_URL: null,
            PLUGGY_ACCOUNTS_PATH: '/accounts',
            PLUGGY_TRANSACTIONS_V2_PATH: '/v2/transactions',
            PLUGGY_TRANSACTIONS_LEGACY_PATH: '/transactions',
            PLUGGY_TRANSACTIONS_API: 'v2',
            PLUGGY_SYNC_JOBS_PER_MINUTE: 30,
            PLUGGY_SYNC_SPACING_MS: 2000,
            PLUGGY_INITIAL_HISTORY_DAYS: 365,
            PLUGGY_SHIFT_INSTALLMENT_DATES: false,
            PLUGGY_ENABLED: true,
            MOCK_PLUGGY_FORCE_401: false,
            MOCK_PLUGGY_REVOKED_ITEMS: []
        });
    });

    it('trata variáveis em branco como ausentes', () => {
        const settings = parseBankConnectionsConfig({
            IS_LOCAL: 'true',
            PLUGGY_DRIVER: '',
            PLUGGY_BASE_URL: ' ',
            PLUGGY_HTTP_TIMEOUT_MS: '',
            MOCK_PLUGGY_REVOKED_ITEMS: ''
        });

        expect(settings).toMatchObject({ PLUGGY_DRIVER: 'mock', PLUGGY_BASE_URL: 'https://api.pluggy.ai', PLUGGY_HTTP_TIMEOUT_MS: 10_000 });
    });

    it('lê os valores informados, tira a barra final da base e normaliza os itens revogados', () => {
        const settings = parseBankConnectionsConfig({
            PLUGGY_DRIVER: 'live',
            PLUGGY_BASE_URL: 'https://pluggy.example/',
            PLUGGY_HTTP_TIMEOUT_MS: '2500',
            PLUGGY_AUTH_PATH: '/v2/auth',
            PLUGGY_ITEM_PATH: '/v2/items',
            PLUGGY_CONNECT_TOKEN_PATH: '/v2/connect_token',
            PLUGGY_CONNECTORS_PATH: '/v2/connectors',
            PLUGGY_WEBHOOK_BASE_URL: 'https://api.vera.example/',
            PLUGGY_ACCOUNTS_PATH: '/v2/accounts',
            PLUGGY_TRANSACTIONS_API: 'legacy',
            PLUGGY_SYNC_JOBS_PER_MINUTE: '12',
            PLUGGY_SYNC_SPACING_MS: '0',
            PLUGGY_INITIAL_HISTORY_DAYS: '90',
            PLUGGY_SHIFT_INSTALLMENT_DATES: 'true',
            MOCK_PLUGGY_FORCE_401: 'true',
            MOCK_PLUGGY_REVOKED_ITEMS: ' AAA , bbb ,,'
        });

        expect(settings).toEqual({
            PLUGGY_DRIVER: 'live',
            PLUGGY_BASE_URL: 'https://pluggy.example',
            PLUGGY_HTTP_TIMEOUT_MS: 2500,
            PLUGGY_AUTH_PATH: '/v2/auth',
            PLUGGY_ITEM_PATH: '/v2/items',
            PLUGGY_CONNECT_TOKEN_PATH: '/v2/connect_token',
            PLUGGY_CONNECTORS_PATH: '/v2/connectors',
            PLUGGY_WEBHOOK_BASE_URL: 'https://api.vera.example',
            PLUGGY_ACCOUNTS_PATH: '/v2/accounts',
            PLUGGY_TRANSACTIONS_V2_PATH: '/v2/transactions',
            PLUGGY_TRANSACTIONS_LEGACY_PATH: '/transactions',
            PLUGGY_TRANSACTIONS_API: 'legacy',
            PLUGGY_SYNC_JOBS_PER_MINUTE: 12,
            PLUGGY_SYNC_SPACING_MS: 0,
            PLUGGY_INITIAL_HISTORY_DAYS: 90,
            PLUGGY_SHIFT_INSTALLMENT_DATES: true,
            PLUGGY_ENABLED: true,
            MOCK_PLUGGY_FORCE_401: true,
            MOCK_PLUGGY_REVOKED_ITEMS: ['aaa', 'bbb']
        });
    });

    it('fora do local o mock nunca é aceito: sem driver ou com mock a Pluggy fica desligada e o boot segue', () => {
        for (const env of [{}, { IS_LOCAL: 'false' }, { PLUGGY_DRIVER: 'mock' }, { IS_LOCAL: 'false', PLUGGY_DRIVER: 'mock' }]) {
            const settings = parseBankConnectionsConfig(env);

            expect(settings.PLUGGY_DRIVER).toBe('live');
            expect(settings.PLUGGY_ENABLED).toBe(false);
        }
        expect(parseBankConnectionsConfig({ PLUGGY_DRIVER: 'live' }).PLUGGY_ENABLED).toBe(true);
    });

    it('recusa driver, url, timeout e caminho inválidos', () => {
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', PLUGGY_DRIVER: 'sandbox' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', PLUGGY_BASE_URL: 'not a url' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', PLUGGY_HTTP_TIMEOUT_MS: '0' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', PLUGGY_AUTH_PATH: 'auth' })).toThrow();
    });

    it('aceita o webhook da Pluggy só em https e o desliga quando a URL está em branco', () => {
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', PLUGGY_WEBHOOK_BASE_URL: 'http://localhost:3333' })).toThrow();
        expect(() => parseBankConnectionsConfig({ IS_LOCAL: 'true', PLUGGY_WEBHOOK_BASE_URL: 'not a url' })).toThrow();
        expect(parseBankConnectionsConfig({ IS_LOCAL: 'true', PLUGGY_WEBHOOK_BASE_URL: ' ' }).PLUGGY_WEBHOOK_BASE_URL).toBeNull();
    });

    it.each([
        ['https://pluggy.example///', 'https://pluggy.example'],
        ['https://pluggy.example/v1/', 'https://pluggy.example/v1'],
        ['https://pluggy.example', 'https://pluggy.example']
    ])('tira só as barras finais de %s', (base: string, expected: string) => {
        expect(parseBankConnectionsConfig({ PLUGGY_DRIVER: 'live', PLUGGY_BASE_URL: base }).PLUGGY_BASE_URL).toBe(expected);
    });
});

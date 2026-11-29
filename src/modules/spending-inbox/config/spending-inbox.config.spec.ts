import { describe, expect, it } from 'vitest';
import { LOCAL_INBOX_DOMAIN, LOCAL_INBOX_SIGNING_SECRET, parseSpendingInboxConfig } from './spending-inbox.config';

const SECRET: string = 'segredo-real-de-teste-com-mais-de-32-caracteres';

describe('spending inbox config', () => {
    it('gives the local environment a domain, a secret and the recommended limits', () => {
        expect(parseSpendingInboxConfig({ IS_LOCAL: 'true' })).toEqual({
            INBOX_EMAIL_DOMAIN: LOCAL_INBOX_DOMAIN,
            INBOX_SIGNING_SECRET: LOCAL_INBOX_SIGNING_SECRET,
            INBOX_MAX_MESSAGE_BYTES: 15 * 1024 * 1024,
            INBOX_DAILY_LIMIT: 20,
            INBOX_MAX_ATTACHMENTS: 5,
            INBOX_MAX_ATTACHMENT_BYTES: 5 * 1024 * 1024,
            INBOX_RETENTION_DAYS: 7
        });
    });

    it('boots outside local without the secret or the domain, leaving receiving off', () => {
        expect(parseSpendingInboxConfig({ IS_LOCAL: 'false', INBOX_SIGNING_SECRET: '' })).toMatchObject({
            INBOX_EMAIL_DOMAIN: null,
            INBOX_SIGNING_SECRET: null
        });
    });

    it('reads the domain, the secret and the limits from the environment', () => {
        expect(
            parseSpendingInboxConfig({
                IS_LOCAL: 'false',
                INBOX_EMAIL_DOMAIN: 'Inbox.Example.com',
                INBOX_SIGNING_SECRET: SECRET,
                INBOX_DAILY_LIMIT: '3'
            })
        ).toMatchObject({ INBOX_EMAIL_DOMAIN: 'inbox.example.com', INBOX_SIGNING_SECRET: SECRET, INBOX_DAILY_LIMIT: 3 });
    });

    it('refuses a short secret and the development secret outside local', () => {
        expect(() => parseSpendingInboxConfig({ IS_LOCAL: 'false', INBOX_SIGNING_SECRET: 'curto' })).toThrow();
        expect(() => parseSpendingInboxConfig({ IS_LOCAL: 'false', INBOX_SIGNING_SECRET: LOCAL_INBOX_SIGNING_SECRET })).toThrow();
    });
});

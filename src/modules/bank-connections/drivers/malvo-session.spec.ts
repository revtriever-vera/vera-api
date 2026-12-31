import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

const API_KEY: string = 'api-key-sentinel-123';
const SECRET: string = 'secret-sentinel-456789';

describe('MalvoSession', () => {
    const session: MalvoSession = new MalvoSession(API_KEY);

    it('não mostra a chave em JSON, inspect nem interpolação', () => {
        expect(JSON.stringify(session)).toBe('"[redacted]"');
        expect(JSON.stringify({ session })).not.toContain(API_KEY);
        expect(inspect(session)).toBe('[redacted]');
        expect(String(session)).toBe('[redacted]');
        expect(session.toString()).not.toContain(API_KEY);
    });

    it('entrega a chave só pelo método explícito', () => {
        expect(session.headerValue()).toBe(API_KEY);
    });
});

describe('MalvoCredentialsPlain', () => {
    const credentials: MalvoCredentialsPlain = new MalvoCredentialsPlain('client-id', SECRET);

    it('não mostra o segredo em JSON, inspect nem interpolação', () => {
        expect(JSON.stringify(credentials)).toBe('"[redacted]"');
        expect(inspect(credentials)).toBe('[redacted]');
        expect(String(credentials)).toBe('[redacted]');
        expect(JSON.stringify({ nested: { credentials } })).not.toContain(SECRET);
    });

    it('entrega o par só pelo método explícito', () => {
        expect(credentials.pair()).toEqual({ clientId: 'client-id', clientSecret: SECRET });
    });
});

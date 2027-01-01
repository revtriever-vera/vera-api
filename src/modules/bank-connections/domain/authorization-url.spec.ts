import { describe, expect, it } from 'vitest';
import { buildOauthRedirectUri, sanitizeAuthorizationUrl } from './authorization-url';

describe('sanitizeAuthorizationUrl', () => {
    it('aceita URL https válida e remove espaços nas bordas', () => {
        expect(sanitizeAuthorizationUrl('  https://bank.example/oauth?state=abc  ')).toBe('https://bank.example/oauth?state=abc');
    });

    it.each([
        null,
        undefined,
        '',
        '   ',
        'http://bank.example/oauth',
        'javascript:alert(1)',
        'data:text/html,hi',
        'https://user:pass@bank.example/oauth',
        'not-a-url',
        `https://bank.example/${'a'.repeat(4100)}`
    ])('descarta endereço inválido ou inseguro %s', (raw) => {
        expect(sanitizeAuthorizationUrl(raw)).toBeNull();
    });
});

describe('buildOauthRedirectUri', () => {
    it('monta o retorno com o id da conexão quando a URL do app é https pública', () => {
        expect(buildOauthRedirectUri('https://app.vera.example/', 'conn-123')).toBe(
            'https://app.vera.example/bank-return?connection=conn-123'
        );
    });

    it.each([
        'http://localhost:5173',
        'https://localhost:5173',
        'https://sub.localhost',
        'http://app.vera.example',
        'https://user:pass@app.vera.example',
        'nao-e-url'
    ])('omite o retorno quando a URL do app é %s', (appUrl: string) => {
        expect(buildOauthRedirectUri(appUrl, 'conn-123')).toBeNull();
    });
});

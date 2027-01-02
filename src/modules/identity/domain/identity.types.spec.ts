import { describe, expect, it } from 'vitest';
import { effectiveLocale, effectiveNewVeraEnabled } from './identity.types';

describe('effectiveNewVeraEnabled', () => {
    it('usa a tela antiga por padrão e só muda as contas sem escolha quando o padrão muda', () => {
        expect(effectiveNewVeraEnabled({ newVeraEnabled: null })).toBe(false);
        expect(effectiveNewVeraEnabled({ newVeraEnabled: null }, true)).toBe(true);
        expect(effectiveNewVeraEnabled({ newVeraEnabled: false }, true)).toBe(false);
        expect(effectiveNewVeraEnabled({ newVeraEnabled: true }, false)).toBe(true);
    });
});

describe('effectiveLocale', () => {
    it('a preferência pessoal vence a da company', () => {
        expect(effectiveLocale({ locale: 'en' }, { locale: 'pt-BR' })).toBe('en');
    });

    it('sem preferência pessoal, segue a da company', () => {
        expect(effectiveLocale({ locale: null }, { locale: 'en' })).toBe('en');
        expect(effectiveLocale({ locale: null }, { locale: 'pt-BR' })).toBe('pt-BR');
    });
});

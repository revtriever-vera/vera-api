import { describe, expect, it } from 'vitest';
import {
    checkAfterFailure,
    cooldownBoundary,
    cooldownLeftSeconds,
    generateLoginCode,
    isLoginCodeUsable,
    loginCodeExpiry,
    sameLoginCodeHash
} from './login-code-rules';

const NOW: Date = new Date('2026-12-19T12:00:00.000Z');

describe('login code rules', () => {
    it('gera 6 dígitos, com zeros à esquerda', () => {
        const codes: string[] = Array.from({ length: 200 }, (): string => generateLoginCode());

        expect(codes.every((code: string): boolean => /^\d{6}$/.test(code))).toBe(true);
        expect(new Set(codes).size).toBeGreaterThan(150);
    });

    it('vale 10 minutos e o intervalo para pedir outro é de 60 segundos', () => {
        expect(loginCodeExpiry(NOW).toISOString()).toBe('2026-12-19T12:10:00.000Z');
        expect(cooldownBoundary(NOW).toISOString()).toBe('2026-12-19T11:59:00.000Z');
    });

    it('conta os segundos que faltam para pedir outro, arredondando para cima', () => {
        expect(cooldownLeftSeconds({ issuedAt: new Date('2026-12-19T11:59:30.500Z') }, NOW)).toBe(31);
        expect(cooldownLeftSeconds({ issuedAt: new Date('2026-12-19T11:59:00.000Z') }, NOW)).toBe(0);
        expect(cooldownLeftSeconds({ issuedAt: new Date('2026-12-19T11:00:00.000Z') }, NOW)).toBe(0);
    });

    it('só usa o código dentro do prazo e com tentativas sobrando', () => {
        const future: Date = new Date('2026-12-19T12:05:00.000Z');

        expect(isLoginCodeUsable({ attempts: 4, expiresAt: future }, NOW)).toBe(true);
        expect(isLoginCodeUsable({ attempts: 5, expiresAt: future }, NOW)).toBe(false);
        expect(isLoginCodeUsable({ attempts: 0, expiresAt: NOW }, NOW)).toBe(false);
    });

    it('compara hashes em tempo constante e recusa hash vazio ou de tamanho diferente', () => {
        expect(sameLoginCodeHash('abcd', 'abcd')).toBe(true);
        expect(sameLoginCodeHash('abcd', 'abce')).toBe(false);
        expect(sameLoginCodeHash('abcd', 'abcdef')).toBe(false);
        expect(sameLoginCodeHash('', '')).toBe(false);
    });

    it('a tentativa errada que chega a 5 gasta o código', () => {
        expect(checkAfterFailure(4)).toBe('invalid');
        expect(checkAfterFailure(5)).toBe('spent');
    });
});

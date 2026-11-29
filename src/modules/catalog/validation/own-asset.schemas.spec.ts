import { describe, expect, it } from 'vitest';
import { createOwnAssetSchema } from './catalog.schemas';

describe('createOwnAssetSchema', () => {
    it('normaliza o ticker para maiúsculas e apara o nome', () => {
        const parsed = createOwnAssetSchema.safeParse({ market: 'US', symbol: ' zzzt ', name: ' Teste Corp ', kind: 'stock' });

        expect(parsed.data).toEqual({ market: 'US', symbol: 'ZZZT', name: 'Teste Corp', kind: 'stock' });
    });

    it('aceita ticker com ponto, hífen e dígitos até 12 caracteres', () => {
        for (const symbol of ['BRK.B', 'BF-B', 'ABCDEFGHIJ12']) {
            expect(createOwnAssetSchema.safeParse({ market: 'US', symbol, name: 'X', kind: 'stock' }).success, symbol).toBe(true);
        }
    });

    it('recusa mercado fora de US e CRYPTO', () => {
        for (const market of ['B3', 'TESOURO', 'CVM', 'EU']) {
            expect(createOwnAssetSchema.safeParse({ market, symbol: 'ZZZT', name: 'X', kind: 'stock' }).success, market).toBe(false);
        }
    });

    it('recusa ticker vazio, com mais de 12 caracteres ou fora de A-Z, 0-9, ponto e hífen', () => {
        for (const symbol of ['', 'ABCDEFGHIJ123', 'ZZ ZT', 'ZZZT$', 'ÁGUA']) {
            expect(createOwnAssetSchema.safeParse({ market: 'US', symbol, name: 'X', kind: 'stock' }).success, symbol).toBe(false);
        }
    });

    it('recusa nome vazio ou acima de 120 caracteres', () => {
        for (const name of ['  ', 'a'.repeat(121)]) {
            expect(createOwnAssetSchema.safeParse({ market: 'US', symbol: 'ZZZT', name, kind: 'stock' }).success).toBe(false);
        }
    });

    it('recusa o tipo de outro mercado', () => {
        expect(createOwnAssetSchema.safeParse({ market: 'US', symbol: 'ZZZT', name: 'X', kind: 'crypto' }).success).toBe(false);
        expect(createOwnAssetSchema.safeParse({ market: 'CRYPTO', symbol: 'ZZZT', name: 'X', kind: 'etf' }).success).toBe(false);
        expect(createOwnAssetSchema.safeParse({ market: 'CRYPTO', symbol: 'ZZZT', name: 'X', kind: 'crypto' }).success).toBe(true);
    });

    it('recusa tipo fora de ação, ETF, REIT e cripto', () => {
        expect(createOwnAssetSchema.safeParse({ market: 'US', symbol: 'ZZZT', name: 'X', kind: 'fii' }).success).toBe(false);
    });
});

import { describe, expect, it } from 'vitest';
import { CONFIDENT_AFFINITY, descriptionAffinity } from './description-affinity';

describe('descriptionAffinity', () => {
    it('dá pontuação máxima para descrições normalizadas iguais ou iguais sem espaço', () => {
        expect(descriptionAffinity('UBER TRIP', 'UBER TRIP')).toBe(3);
        expect(descriptionAffinity('MERCADO LIVRE', 'MERCADOLIVRE')).toBe(3);
        expect(descriptionAffinity('SMART FIT', 'SMARTFIT')).toBe(3);
    });

    it('considera confiável quando todas as palavras relevantes da menor estão na maior', () => {
        expect(descriptionAffinity('SALARIO EMPRESA X CREDITO DE SALARIO', 'SALARIO EMPRESA X')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('SPOTIFY BRASIL', 'SPOTIFY')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('UBER TRIP', 'UBER')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('DROGASIL', 'DROGASIL FILIAL 2')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('EXTRA SUPERMERCADO', 'SUPERMERCADO EXTRA')).toBe(CONFIDENT_AFFINITY);
    });

    it('não dá confiança quando apenas parte das palavras coincide', () => {
        expect(descriptionAffinity('JOAO SILVA', 'MARIA SILVA')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('POSTO SHELL CENTRO', 'POSTO SHELL AEROPORTO')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('UBER TRIP', 'UBER DO BRASIL')).toBeLessThan(CONFIDENT_AFFINITY);
    });

    it('não confunde estabelecimentos diferentes mesmo com palavras bancárias genéricas em comum', () => {
        expect(descriptionAffinity('UBER TRIP', 'PADARIA ESTRELA')).toBe(0);
        expect(descriptionAffinity('TRANSFERENCIA ENVIADA PELO PIX MARIA', 'TRANSFERENCIA ENVIADA PELO PIX JOAO')).toBe(0);
        expect(descriptionAffinity('TRANSFERENCIA ENVIADA PELO PIX MARIA', 'PIX')).toBe(0);
        expect(descriptionAffinity('COMPRA DEBITO LOJA', 'COMPRA DEBITO POSTO')).toBe(0);
        expect(descriptionAffinity('BAR', 'EMBARQUE')).toBe(0);
    });

    it('trata texto vazio como zero e texto genérico idêntico como exato', () => {
        expect(descriptionAffinity('', 'UBER TRIP')).toBe(0);
        expect(descriptionAffinity('UBER TRIP', '')).toBe(0);
        expect(descriptionAffinity('PIX', 'PIX')).toBe(3);
    });
});

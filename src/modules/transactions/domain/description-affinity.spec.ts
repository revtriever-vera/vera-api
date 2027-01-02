import { describe, expect, it } from 'vitest';
import { CONFIDENT_AFFINITY, descriptionAffinity } from './description-affinity';

describe('descriptionAffinity', () => {
    it('dá pontuação máxima para descrições normalizadas iguais ou iguais sem espaço', () => {
        expect(descriptionAffinity('UBER TRIP', 'UBER TRIP')).toBe(3);
        expect(descriptionAffinity('MERCADO LIVRE', 'MERCADOLIVRE')).toBe(3);
        expect(descriptionAffinity('SMART FIT', 'SMARTFIT')).toBe(3);
    });

    it('considera confiável quando todos ou metade dos termos relevantes coincidem', () => {
        expect(descriptionAffinity('SALARIO EMPRESA X CREDITO DE SALARIO', 'SALARIO EMPRESA X')).toBe(2);
        expect(descriptionAffinity('SPOTIFY BRASIL', 'SPOTIFY')).toBe(2);
        expect(descriptionAffinity('EXTRA SUPERMERCADO', 'SUPERMERCADO EXTRA')).toBe(2);
        expect(descriptionAffinity('UBER TRIP', 'UBER DO BRASIL')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('MERCADOLIVRE', 'MERCADOLIVREBRASIL')).toBe(CONFIDENT_AFFINITY);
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

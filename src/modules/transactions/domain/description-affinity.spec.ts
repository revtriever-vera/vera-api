import { describe, expect, it } from 'vitest';
import { CONFIDENT_AFFINITY, descriptionAffinity } from './description-affinity';

describe('descriptionAffinity', () => {
    it('dá pontuação máxima para descrições normalizadas iguais ou iguais sem espaço', () => {
        expect(descriptionAffinity('UBER TRIP', 'UBER TRIP')).toBe(3);
        expect(descriptionAffinity('MERCADO LIVRE', 'MERCADOLIVRE')).toBe(3);
        expect(descriptionAffinity('SMART FIT', 'SMARTFIT')).toBe(3);
    });

    it('considera confiável quando todas as palavras relevantes da menor estão na maior, ignorando só preposições', () => {
        expect(descriptionAffinity('SALARIO EMPRESA X CREDITO DE SALARIO', 'SALARIO EMPRESA X')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('SPOTIFY BRASIL', 'SPOTIFY')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('UBER TRIP', 'UBER')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('DROGASIL', 'DROGASIL FILIAL 2')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('EXTRA SUPERMERCADO', 'SUPERMERCADO EXTRA')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('PADARIA DA ESQUINA', 'PADARIA DE ESQUINA')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('SAQUE BANCO 24H', 'SAQUE')).toBe(CONFIDENT_AFFINITY);
    });

    it('palavras curtas contam na comparação e diferenciam pessoas e unidades distintas', () => {
        expect(descriptionAffinity('ANA LI', 'ANA WU')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('SALARIO EMPRESA X', 'SALARIO EMPRESA Y')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('DROGASIL 2', 'DROGASIL 3')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('PIX ANA LI', 'ANA LI')).toBe(CONFIDENT_AFFINITY);
    });

    it('não dá confiança quando apenas parte das palavras coincide', () => {
        expect(descriptionAffinity('JOAO SILVA', 'MARIA SILVA')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('POSTO SHELL CENTRO', 'POSTO SHELL AEROPORTO')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('UBER TRIP', 'UBER DO BRASIL')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('TRANSFERENCIA ENVIADA PELO PIX MARIA', 'TRANSFERENCIA ENVIADA PELO PIX JOAO')).toBeLessThan(
            CONFIDENT_AFFINITY
        );
        expect(descriptionAffinity('COMPRA DEBITO LOJA', 'COMPRA DEBITO POSTO')).toBeLessThan(CONFIDENT_AFFINITY);
    });

    it('não confunde estabelecimentos diferentes sem palavras em comum', () => {
        expect(descriptionAffinity('UBER TRIP', 'PADARIA ESTRELA')).toBe(0);
        expect(descriptionAffinity('BAR', 'EMBARQUE')).toBe(0);
    });

    it('trata texto vazio ou só preposições diferentes como zero e texto idêntico como exato', () => {
        expect(descriptionAffinity('', 'UBER TRIP')).toBe(0);
        expect(descriptionAffinity('UBER TRIP', '')).toBe(0);
        expect(descriptionAffinity('DE', 'DA')).toBe(0);
        expect(descriptionAffinity('DE', 'DE')).toBe(3);
        expect(descriptionAffinity('PIX', 'PIX')).toBe(3);
    });
});

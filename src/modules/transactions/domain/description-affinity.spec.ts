import { describe, expect, it } from 'vitest';
import { CONFIDENT_AFFINITY, descriptionAffinity, EXACT_AFFINITY } from './description-affinity';

describe('descriptionAffinity', () => {
    it('dá pontuação máxima para descrições normalizadas iguais ou iguais sem espaço', () => {
        expect(descriptionAffinity('UBER TRIP', 'UBER TRIP')).toBe(EXACT_AFFINITY);
        expect(descriptionAffinity('MERCADO LIVRE', 'MERCADOLIVRE')).toBe(EXACT_AFFINITY);
        expect(descriptionAffinity('SMART FIT', 'SMARTFIT')).toBe(EXACT_AFFINITY);
    });

    it('considera confiável quando todas as palavras relevantes da menor estão na maior, ignorando preposições e termos bancários genéricos', () => {
        expect(descriptionAffinity('SALARIO EMPRESA X CREDITO DE SALARIO', 'SALARIO EMPRESA X')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('SPOTIFY BRASIL', 'SPOTIFY')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('UBER TRIP', 'UBER')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('DROGASIL', 'DROGASIL FILIAL 2')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('EXTRA SUPERMERCADO', 'SUPERMERCADO EXTRA')).toBe(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('PADARIA DA ESQUINA', 'PADARIA DE ESQUINA')).toBe(CONFIDENT_AFFINITY);
    });

    it('palavras curtas que não sejam genéricas nem preposições continuam contando', () => {
        expect(descriptionAffinity('ANA LI', 'ANA WU')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('SALARIO EMPRESA X', 'SALARIO EMPRESA Y')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('DROGASIL 2', 'DROGASIL 3')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('PIX ANA LI', 'ANA LI')).toBe(CONFIDENT_AFFINITY);
    });

    it('palavras bancárias genéricas não dão confiança e descrição feita só delas casa apenas se for igual', () => {
        expect(descriptionAffinity('PIX ANA', 'PIX')).toBe(0);
        expect(descriptionAffinity('TRANSFERENCIA ENVIADA PELO PIX MARIA', 'PIX')).toBe(0);
        expect(descriptionAffinity('TRANSFERENCIA ENVIADA PELO PIX MARIA', 'TRANSFERENCIA ENVIADA PELO PIX JOAO')).toBe(0);
        expect(descriptionAffinity('COMPRA DEBITO LOJA', 'COMPRA DEBITO POSTO')).toBe(0);
        expect(descriptionAffinity('SAQUE BANCO 24H', 'SAQUE')).toBe(0);
        expect(descriptionAffinity('PIX', 'TED')).toBe(0);
        expect(descriptionAffinity('PIX', 'PIX')).toBe(EXACT_AFFINITY);
        expect(descriptionAffinity('SAQUE', 'SAQUE')).toBe(EXACT_AFFINITY);
    });

    it('não dá confiança quando apenas parte das palavras relevantes coincide', () => {
        expect(descriptionAffinity('JOAO SILVA', 'MARIA SILVA')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('POSTO SHELL CENTRO', 'POSTO SHELL AEROPORTO')).toBeLessThan(CONFIDENT_AFFINITY);
        expect(descriptionAffinity('UBER TRIP', 'UBER DO BRASIL')).toBeLessThan(CONFIDENT_AFFINITY);
    });

    it('não confunde estabelecimentos diferentes sem palavras em comum', () => {
        expect(descriptionAffinity('UBER TRIP', 'PADARIA ESTRELA')).toBe(0);
        expect(descriptionAffinity('BAR', 'EMBARQUE')).toBe(0);
    });

    it('trata texto vazio ou só preposições diferentes como zero e texto idêntico como exato', () => {
        expect(descriptionAffinity('', 'UBER TRIP')).toBe(0);
        expect(descriptionAffinity('UBER TRIP', '')).toBe(0);
        expect(descriptionAffinity('DE', 'DA')).toBe(0);
        expect(descriptionAffinity('DE', 'DE')).toBe(EXACT_AFFINITY);
    });
});

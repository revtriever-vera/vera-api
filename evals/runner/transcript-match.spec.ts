import { describe, expect, it } from 'vitest';
import { missingKeywords, normalizedTokensOf, transcriptHits } from './transcript-match';

describe('transcript-match', () => {
    it('normaliza minúsculas, acento e pontuação', () => {
        expect(normalizedTokensOf('Marca reunião, com o Contador!')).toEqual(['marca', 'reuniao', 'com', 'o', 'contador']);
    });

    it('número por extenso vira dígito, em pt-BR e em inglês', () => {
        expect(normalizedTokensOf('gastei oitenta reais')).toEqual(['gastei', '80', 'reais']);
        expect(normalizedTokensOf('cento e vinte e cinco')).toEqual(['125']);
        expect(normalizedTokensOf('dois mil e quinhentos')).toEqual(['2500']);
        expect(normalizedTokensOf('sexta às dez')).toEqual(['sexta', 'as', '10']);
        expect(normalizedTokensOf('twenty five')).toEqual(['25']);
    });

    it('dois números seguidos não se somam quando o segundo é maior', () => {
        expect(normalizedTokensOf('trinta e dois e cinquenta no uber')).toEqual(['32', 'e', '50', 'no', 'uber']);
    });

    it('dígitos colados em letra ou em vírgula se separam', () => {
        expect(normalizedTokensOf('R$ 32,50 às 10h')).toEqual(['r', '32', '50', 'as', '10', 'h']);
    });

    it('o "e" que não liga números fica como palavra', () => {
        expect(normalizedTokensOf('mercado e farmácia')).toEqual(['mercado', 'e', 'farmacia']);
    });

    it('acerta quando todas as palavras-chave estão na transcrição, escritas em dígito ou por extenso', () => {
        expect(transcriptHits('Gastei 80 reais no mercado.', ['80', 'mercado'], false)).toBe(true);
        expect(transcriptHits('gastei oitenta reais no mercado', ['80', 'mercado'], false)).toBe(true);
        expect(transcriptHits('Marca reunião com o contador sexta às dez.', ['sexta', '10', 'contador'], false)).toBe(true);
        expect(missingKeywords('gastei oitenta reais na feira', ['80', 'mercado'])).toEqual(['mercado']);
    });

    it('o ruído acerta só com texto vazio ou só pontuação', () => {
        expect(transcriptHits('', [], true)).toBe(true);
        expect(transcriptHits(' ... ', [], true)).toBe(true);
        expect(transcriptHits('obrigado', [], true)).toBe(false);
    });
});

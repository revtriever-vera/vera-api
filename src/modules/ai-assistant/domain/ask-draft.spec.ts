import { describe, expect, it } from 'vitest';
import { previewOf } from './ask-draft';

describe('previewOf', () => {
    it('mostra só as palavras completas', () => {
        expect(previewOf('Você tem R$ 32.9')).toBe('Você tem R$');
        expect(previewOf('Você')).toBe('');
    });

    it('segura o número até conhecer a unidade', () => {
        expect(previewOf('O rendimento foi de 5 ')).toBe('O rendimento foi de');
        expect(previewOf('O rendimento foi de 5 %')).toBe('O rendimento foi de');
        expect(previewOf('O rendimento foi de **5**  pon')).toBe('O rendimento foi de');
        expect(previewOf('O rendimento foi de 5 % no')).toBe('O rendimento foi de 5 %');
        expect(previewOf('Você tem 5 metas em')).toBe('Você tem 5 metas');
    });

    it('segura o negrito até ele fechar', () => {
        expect(previewOf('Você tem **R$ 32.942 inv')).toBe('Você tem');
        expect(previewOf('Você tem **R$ 32.942** inv')).toBe('Você tem **R$ 32.942**');
    });

    it('segura o marcador e o link até fecharem', () => {
        expect(previewOf('Gastou em [[cat:eating_out]] e em [[cat:tra')).toBe('Gastou em [[cat:eating_out]] e em');
        expect(previewOf('Veja em [Dados e privacidade](/configur')).toBe('Veja em');
        expect(previewOf('Veja em [Dados e privacidade](/configuracoes) agora')).toBe('Veja em [Dados e privacidade](/configuracoes)');
    });

    it('numa tabela, mostra só as linhas completas', () => {
        const table: string = 'Sua carteira:\n| Classe | Valor |\n|---|---|\n| Ações | R$ 1';
        expect(previewOf(table)).toBe('Sua carteira:\n| Classe | Valor |\n|---|---|');
        expect(previewOf('| Classe | Va')).toBe('');
    });
});

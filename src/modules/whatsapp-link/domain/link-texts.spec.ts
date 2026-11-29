import { describe, expect, it } from 'vitest';
import { linkTextsFor, welcomeTextFor } from './link-texts';

describe('boas-vindas do vínculo', () => {
    it('com o áudio desligado fica exatamente como hoje', () => {
        expect(welcomeTextFor('pt-BR', false)).toBe(linkTextsFor('pt-BR').welcome);
        expect(welcomeTextFor('pt-BR', false)).toBe(
            'Número confirmado. Exemplos do que você pode mandar: "quanto gastei este mês?" ou "como está minha carteira?". ' +
                'Pix e pagamentos a Vera não faz.'
        );
        expect(welcomeTextFor('en', false)).toBe(linkTextsFor('en').welcome);
    });

    it('com o áudio ligado convida a mandar áudio, com um exemplo falado', () => {
        expect(welcomeTextFor('pt-BR', true)).toContain('Pode mandar por áudio também, como "gastei 80 no mercado".');
        expect(welcomeTextFor('pt-BR', true)).toMatch(/^Número confirmado\./);
        expect(welcomeTextFor('en', true)).toContain('voice note');
    });
});

import { describe, expect, it } from 'vitest';
import { linkTextsFor, welcomeTextOf } from './link-texts';

describe('boas-vindas do vínculo', () => {
    it('com o áudio desligado fica exatamente como hoje', () => {
        expect(welcomeTextOf('pt-BR', false, false)).toBe(linkTextsFor('pt-BR').welcome);
        expect(welcomeTextOf('pt-BR', false, false)).toBe(
            'Número confirmado. Exemplos do que você pode mandar: "quanto gastei este mês?" ou "como está minha carteira?". ' +
                'Pix e pagamentos a Vera não faz.'
        );
        expect(welcomeTextOf('en', false, false)).toBe(linkTextsFor('en').welcome);
    });

    it('com o áudio ligado convida a mandar áudio, com um exemplo falado', () => {
        expect(welcomeTextOf('pt-BR', false, true)).toContain('Pode mandar por áudio também, como "gastei 80 no mercado".');
        expect(welcomeTextOf('pt-BR', false, true)).toMatch(/^Número confirmado\./);
        expect(welcomeTextOf('en', false, true)).toContain('voice note');
    });

    it('com os avisos ligados, diz que a Vera avisa por ali e como parar, sem mudar a palavra que desvincula', () => {
        const text: string = welcomeTextOf('pt-BR', true, false);
        expect(text.startsWith(linkTextsFor('pt-BR').welcome)).toBe(true);
        expect(text).toContain('"Não avisar mais"');
        expect(text).toContain('Configurações › Avisos');
        expect(welcomeTextOf('en', true, false)).toContain('Settings › Notices');
    });

    it('com áudio e avisos ligados, convida ao áudio e depois fala dos avisos', () => {
        const text: string = welcomeTextOf('pt-BR', true, true);
        expect(text.startsWith(linkTextsFor('pt-BR').welcomeAudio)).toBe(true);
        expect(text).toContain('Configurações › Avisos');
    });
});

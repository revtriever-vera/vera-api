import { describe, expect, it } from 'vitest';
import { linkTextsFor, welcomeTextOf } from './link-texts';

describe('welcomeTextOf', () => {
    it('com os avisos desligados, a confirmação do vínculo não muda', () => {
        expect(welcomeTextOf('pt-BR', false)).toBe(linkTextsFor('pt-BR').welcome);
    });

    it('com os avisos ligados, diz que a Vera avisa por ali e como parar, sem mudar a palavra que desvincula', () => {
        const text: string = welcomeTextOf('pt-BR', true);
        expect(text.startsWith(linkTextsFor('pt-BR').welcome)).toBe(true);
        expect(text).toContain('"Não avisar mais"');
        expect(text).toContain('Configurações › Avisos');
        expect(welcomeTextOf('en', true)).toContain('Settings › Notices');
    });
});

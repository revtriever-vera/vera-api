import { describe, expect, it } from 'vitest';
import { HELP_CATALOG } from './help-catalog';
import { normalizedWords } from '../../../../shared/text/text-search';
import { searchHelp } from './help-search';
import { HelpEntry } from './help.types';

function idsOf(query: string, locale: 'pt-BR' | 'en' = 'pt-BR'): string[] {
    return searchHelp(HELP_CATALOG, query, locale).map((entry: HelpEntry): string => entry.id);
}

describe('normalizedWords', () => {
    it('tira acento, caixa e palavras vazias', () => {
        expect(normalizedWords('Como eu IMPORTO o extrato?')).toEqual(['importo', 'extrato']);
    });
});

describe('searchHelp', () => {
    it.each(['o que você consegue fazer?', 'O que a Vera consegue fazer por mim? Me responde em lista.'])(
        'explica consultas, confirmação e limites para "%s"',
        (query: string) => {
            const entries: readonly HelpEntry[] = searchHelp(HELP_CATALOG, query, 'pt-BR');
            const body: string = entries[0]?.texts['pt-BR'].body ?? '';
            expect(body).toContain('consulta');
            expect(body).toMatch(/confirmação.*gasto.*objetivo.*categorizar/u);
            expect(body).toContain('aporte');
            expect(body).toContain('não acessa seu banco nem movimenta dinheiro');
            for (const entry of entries) {
                expect(entry.texts['pt-BR'].body).not.toMatch(/só lê/iu);
                expect(entry.texts.en.body).not.toMatch(/only reads/iu);
            }
        }
    );

    it('acha pela palavra-chave', () => {
        expect(idsOf('onde aportar')[0]).toBe('portfolio-contribution');
        expect(idsOf('meta de economia')[0]).toBe('savings-goal');
    });

    it('acha por sinônimo', () => {
        expect(idsOf('como faço para reduzir gastos')).toContain('spending-cuts');
        expect(idsOf('quanto custa o premium')[0]).toBe('plan-premium');
        expect(idsOf('how do I delete my account', 'en')[0]).toBe('delete-account');
    });

    it('acha pelo plural e pela forma conjugada', () => {
        expect(idsOf('como importo meus extratos')[0]).toBe('import-statement');
    });

    it('acha a página Patrimônio para bens, dívidas e patrimônio, e a visão geral para o total investido', () => {
        expect(idsOf('onde informo meu FGTS')[0]).toBe('net-worth-items');
        expect(idsOf('cadastrar carro')[0]).toBe('net-worth-items');
        expect(idsOf('vendi o carro, como tiro da soma')[0]).toBe('net-worth-items');
        expect(idsOf('quanto eu devo')[0]).toBe('net-worth');
        expect(idsOf('qual o meu patrimônio')[0]).toBe('net-worth');
        expect(idsOf('where do I add my mortgage', 'en')[0]).toBe('net-worth-items');
        expect(idsOf('quanto tenho investido')[0]).toBe('portfolio-overview');
    });

    it('devolve no máximo 3 entradas', () => {
        expect(idsOf('carteira ativos meta aporte objetivos gastos').length).toBeLessThanOrEqual(3);
    });

    it('devolve vazio sem resultado ou sem palavra útil', () => {
        expect(idsOf('receita de bolo de cenoura')).toEqual([]);
        expect(idsOf('como o')).toEqual([]);
        expect(idsOf('')).toEqual([]);
    });
});

import { describe, expect, it } from 'vitest';
import { JsonObject } from '../../../../core/llm/llm.types';
import {
    learnLinkOf,
    learnRoutesOf,
    SearchableMaterial,
    searchMaterials,
    studyForMePayload,
    studySearchPayload,
    StudySuggestionRef
} from './study-answers';

function material(overrides: Partial<SearchableMaterial>): SearchableMaterial {
    return {
        id: 'b3-fgc',
        source: 'b3',
        format: 'page',
        theme: 'fgc',
        title: 'Fundo Garantidor de Créditos (FGC)',
        summary: 'O que o FGC cobre e o limite por CPF.',
        keywords: ['fgc', 'garantia'],
        synonyms: ['o que é o fgc'],
        ...overrides
    };
}

const LIBRARY: readonly SearchableMaterial[] = [
    material({}),
    material({
        id: 'td-rentabilidade-negativa',
        source: 'tesouro_direto',
        theme: 'vencimento',
        title: 'Rentabilidade negativa? Calma, entenda',
        summary: 'Por que o saldo de um título pode cair no meio do caminho.',
        keywords: ['marcação a mercado', 'mark to market'],
        synonyms: []
    }),
    material({
        id: 'bcb-caderno',
        source: 'bcb',
        format: 'pdf',
        theme: 'orcamento',
        title: 'Caderno de Educação Financeira',
        summary: 'Orçamento, consumo e crédito.',
        keywords: ['educação financeira', 'orçamento'],
        synonyms: []
    })
];

function idsOf(found: readonly SearchableMaterial[]): string[] {
    return found.map((item: SearchableMaterial): string => item.id);
}

describe('searchMaterials', () => {
    it('acha pelo assunto, pela palavra-chave e pelo sinônimo, nos dois idiomas', () => {
        expect(idsOf(searchMaterials(LIBRARY, 'quero entender o FGC'))[0]).toBe('b3-fgc');
        expect(idsOf(searchMaterials(LIBRARY, 'o que é marcação a mercado?'))[0]).toBe('td-rentabilidade-negativa');
        expect(idsOf(searchMaterials(LIBRARY, 'what is mark to market'))[0]).toBe('td-rentabilidade-negativa');
    });

    it('não acha nada para um assunto fora da biblioteca', () => {
        expect(searchMaterials(LIBRARY, 'previsão do tempo')).toEqual([]);
    });
});

describe('studySearchPayload', () => {
    it('no app, devolve título, resumo, fonte, tema e o link interno, nunca a URL da fonte', () => {
        const payload: JsonObject = studySearchPayload(LIBRARY, 'FGC', 'pt-BR', true);
        expect(payload).toEqual({
            materiais: [
                {
                    titulo: 'Fundo Garantidor de Créditos (FGC)',
                    resumo: 'O que o FGC cobre e o limite por CPF.',
                    fonte: 'Bora Investir, da B3',
                    tema: 'fgc',
                    link: '/learn/b3-fgc'
                }
            ],
            tela: { nome: 'Aprender', link: '/learn' }
        });
        expect(JSON.stringify(payload)).not.toContain('https://');
    });

    it('sem link no canal que não aceita link, e diz que a fonte está em português na conta em inglês', () => {
        const payload: JsonObject = studySearchPayload(LIBRARY, 'educação financeira', 'en', false);
        expect(payload).toEqual({
            materiais: [
                {
                    titulo: 'Caderno de Educação Financeira',
                    resumo: 'Orçamento, consumo e crédito.',
                    fonte: 'Banco Central',
                    tema: 'orcamento',
                    formato: 'PDF'
                }
            ],
            idiomaDaFonte: 'pt-BR',
            tela: { nome: 'Learn' }
        });
        expect(JSON.stringify(payload)).not.toContain('/learn');
    });

    it('sem resultado, aponta a tela Aprender', () => {
        expect(studySearchPayload(LIBRARY, 'receita de bolo', 'pt-BR', true)).toEqual({
            status: 'no_result',
            materiais: [],
            tela: { nome: 'Aprender', link: '/learn' }
        });
    });
});

describe('studyForMePayload', () => {
    const suggestions: readonly StudySuggestionRef[] = [
        {
            reason: 'Seus FIIs são 42% do que você tem investido.',
            material: material({ id: 'cvm-fii', source: 'cvm', theme: 'fiis', title: 'FII' })
        }
    ];

    it('devolve o motivo de cada material com o link interno', () => {
        expect(studyForMePayload(suggestions, 'pt-BR', true)).toEqual({
            sugestoes: [
                {
                    motivo: 'Seus FIIs são 42% do que você tem investido.',
                    titulo: 'FII',
                    resumo: 'O que o FGC cobre e o limite por CPF.',
                    fonte: 'CVM',
                    tema: 'fiis',
                    link: '/learn/cvm-fii'
                }
            ],
            tela: { nome: 'Aprender', link: '/learn' }
        });
    });

    it('no WhatsApp, sem link nenhum', () => {
        expect(JSON.stringify(studyForMePayload(suggestions, 'pt-BR', false))).not.toContain('/learn');
    });

    it('sem sugestão, diz o status e aponta a tela Aprender', () => {
        expect(studyForMePayload([], 'en', true)).toEqual({
            status: 'no_suggestions',
            sugestoes: [],
            tela: { nome: 'Learn', link: '/learn' }
        });
    });
});

describe('learnRoutesOf', () => {
    it('monta o caminho /learn/<id> de cada material', () => {
        expect(learnLinkOf('b3-fgc')).toBe('/learn/b3-fgc');
        expect([...learnRoutesOf(['b3-fgc', 'cvm-fii'])]).toEqual(['/learn/b3-fgc', '/learn/cvm-fii']);
    });
});

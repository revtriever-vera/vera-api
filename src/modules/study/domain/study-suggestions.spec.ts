import { describe, expect, it } from 'vitest';
import { FORBIDDEN_VOICE_TERMS } from '../../../../test/support/voice-of-vera';
import { APP_LOCALES, AppLocale } from '../../../shared/i18n/locale';
import { STUDY_CATALOG } from './study-catalog';
import { anonymousReasonOf, reasonOf } from './study-reason';
import { FiredTrigger, StudySuggestion } from './study-situation.types';
import { suggestMaterials } from './study-suggestions';
import { StudyModules } from './study.types';

const BOTH: StudyModules = { portfolio: true, spending: true };

const ALL_FIRED: readonly FiredTrigger[] = [
    { trigger: 'fgc_over_limit', groupName: 'Banco A' },
    { trigger: 'maturity_soon', name: 'Tesouro IPCA+ 2027', maturityDate: '2027-06-15', classKey: 'rf_ipca' },
    { trigger: 'class_concentration', classKey: 'fii', shareBps: 4200 },
    { trigger: 'issuer_concentration', groupName: 'Banco A', shareBps: 2500 },
    { trigger: 'target_deviation', className: 'FIIs', shareBps: 4200, targetBps: 700 },
    { trigger: 'spending_above_average', categoryName: 'Mercado', deltaBps: 3500, averageMonths: 3 },
    { trigger: 'cut_suggested', goalBps: 2000 },
    { trigger: 'goal_behind', goalName: 'Viagem' }
];

function suggest(fired: readonly FiredTrigger[], modules: StudyModules = BOTH, locale: AppLocale = 'pt-BR'): StudySuggestion[] {
    return suggestMaterials({ catalog: STUDY_CATALOG, modules, fired, locale, reason: reasonOf });
}

function idsOf(suggestions: readonly StudySuggestion[]): string[] {
    return suggestions.map((suggestion: StudySuggestion): string => suggestion.material.id);
}

describe('suggestMaterials', () => {
    it('sem gatilho, a lista vem vazia', () => {
        expect(suggest([])).toEqual([]);
    });

    it('devolve no máximo 3, na ordem de prioridade, um material por gatilho', () => {
        const suggestions: StudySuggestion[] = suggest(ALL_FIRED);

        expect(suggestions.map((suggestion: StudySuggestion): string => suggestion.trigger)).toEqual([
            'fgc_over_limit',
            'maturity_soon',
            'class_concentration'
        ]);
        expect(idsOf(suggestions)).toEqual(['cvm-titulos-bancarios', 'td-ipca', 'cvm-fii']);
    });

    it('Aprender e copiloto usam o total investido para a concentração por classe', () => {
        const fixed: FiredTrigger = { trigger: 'class_concentration', classKey: 'rf_pos', shareBps: 8480 };
        for (const reason of [reasonOf, anonymousReasonOf]) {
            expect(reason(fixed, 'pt-BR')).toBe('Sua renda fixa pós-fixada é 85% do que você tem investido.');
            expect(reason(fixed, 'en')).toContain('85% of your investments');
        }
    });

    it('Aprender e copiloto deixam claro que os 100% do emissor excluem títulos vencidos', () => {
        const issuer: FiredTrigger = { trigger: 'issuer_concentration', groupName: 'Banco A', shareBps: 10_000 };
        for (const reason of [reasonOf, anonymousReasonOf]) {
            expect(reason(issuer, 'pt-BR')).toBe('Banco A concentra 100% do que você tem investido, sem contar títulos vencidos.');
            expect(reason(issuer, 'en')).toBe('Banco A holds 100% of your investments, excluding matured securities.');
        }
    });

    it('FII concentrado leva ao material de FII com o percentual no motivo', () => {
        const [first]: StudySuggestion[] = suggest([{ trigger: 'class_concentration', classKey: 'fii', shareBps: 4200 }]);

        expect(first).toMatchObject({
            trigger: 'class_concentration',
            classKey: 'fii',
            reason: 'Seus FIIs são 42% do que você tem investido.'
        });
        expect(first?.material.theme).toBe('fiis');
    });

    it('classe sem material próprio (ações dos EUA) leva ao material de diversificação', () => {
        const [first]: StudySuggestion[] = suggest([{ trigger: 'class_concentration', classKey: 'acoes_eua', shareBps: 5000 }]);

        expect(first?.material).toMatchObject({ id: 'b3-diversificar', theme: 'diversificacao' });
    });

    it('vencimento prefere o material da classe do título; sem classe, o material geral de vencimento', () => {
        const [ipca]: StudySuggestion[] = suggest([ALL_FIRED[1] as FiredTrigger]);
        const [cdb]: StudySuggestion[] = suggest([
            { trigger: 'maturity_soon', name: 'CDB Banco A', maturityDate: '2027-03-10', classKey: 'rf_pos' }
        ]);

        expect(ipca?.material.id).toBe('td-ipca');
        expect(ipca?.reason).toBe('Tesouro IPCA+ 2027 vence em junho de 2027.');
        expect(cdb?.material.id).toBe('td-resgate-antecipado');
        expect(cdb?.material.classKeys).toEqual([]);
    });

    it('gasto acima da média leva ao material de orçamento com a categoria e o percentual no motivo', () => {
        const [first]: StudySuggestion[] = suggest([ALL_FIRED[5] as FiredTrigger]);

        expect(first?.material.theme).toBe('orcamento');
        expect(first?.reason).toBe('Mercado está 35% acima da média dos últimos 3 meses.');
    });

    it('nunca repete o mesmo material: concentração de classe e de emissor caem em materiais diferentes', () => {
        const suggestions: StudySuggestion[] = suggest([
            { trigger: 'class_concentration', classKey: 'acoes_eua', shareBps: 5000 },
            { trigger: 'issuer_concentration', groupName: 'Banco A', shareBps: 2500 }
        ]);

        expect(new Set(idsOf(suggestions)).size).toBe(suggestions.length);
        expect(suggestions).toHaveLength(2);
    });

    it('com Gastos desligado, os gatilhos de gastos não trazem material', () => {
        expect(suggest(ALL_FIRED.slice(5, 7), { portfolio: true, spending: false })).toEqual([]);
    });

    it('com Investimentos desligado, os gatilhos da carteira não trazem material e o de objetivo continua', () => {
        const suggestions: StudySuggestion[] = suggest(ALL_FIRED.slice(0, 5).concat(ALL_FIRED.slice(7)), {
            portfolio: false,
            spending: true
        });

        expect(suggestions.map((suggestion: StudySuggestion): string => suggestion.trigger)).toEqual(['goal_behind']);
    });

    it('em en, o motivo e o material vêm em inglês', () => {
        const [first]: StudySuggestion[] = suggest([ALL_FIRED[2] as FiredTrigger], BOTH, 'en');

        expect(first?.reason).toBe('Your FIIs are 42% of your investments.');
        expect(first?.material.title).toBe('Real estate investment funds (FII)');
    });
});

describe('reasonOf', () => {
    it('cada gatilho tem motivo nos dois idiomas, sem termo proibido e com ponto final', () => {
        const pairs: [AppLocale, FiredTrigger][] = APP_LOCALES.flatMap((locale: AppLocale): [AppLocale, FiredTrigger][] =>
            ALL_FIRED.map((fired: FiredTrigger): [AppLocale, FiredTrigger] => [locale, fired])
        );
        for (const [locale, fired] of pairs) {
            const reason: string = reasonOf(fired, locale);
            expect(reason).not.toMatch(FORBIDDEN_VOICE_TERMS[locale]);
            expect(reason.endsWith('.')).toBe(true);
        }
    });

    it('monta o motivo de cada gatilho com os números da conta', () => {
        expect(ALL_FIRED.map((fired: FiredTrigger): string => reasonOf(fired, 'pt-BR'))).toEqual([
            'O que você tem em Banco A passa do limite de garantia do FGC.',
            'Tesouro IPCA+ 2027 vence em junho de 2027.',
            'Seus FIIs são 42% do que você tem investido.',
            'Banco A concentra 25% do que você tem investido, sem contar títulos vencidos.',
            'A classe FIIs está em 42% da carteira, com meta de 7%.',
            'Mercado está 35% acima da média dos últimos 3 meses.',
            'Os gastos do último mês não deixam espaço para a meta de guardar 20% da renda.',
            'O objetivo “Viagem” está atrasado.'
        ]);
        expect(reasonOf(ALL_FIRED[1] as FiredTrigger, 'en')).toBe('Tesouro IPCA+ 2027 matures in June 2027.');
    });

    it('com um mês só de histórico, fala do mês anterior', () => {
        const fired: FiredTrigger = { trigger: 'spending_above_average', categoryName: 'Mercado', deltaBps: 1000, averageMonths: 1 };

        expect(reasonOf(fired, 'pt-BR')).toBe('Mercado está 10% acima da média do mês anterior.');
        expect(reasonOf(fired, 'en')).toBe("Mercado is 10% above last month's average.");
    });
});

describe('anonymousReasonOf', () => {
    it('tira do motivo o nome que a pessoa digitou e mantém os números', () => {
        expect(ALL_FIRED.map((fired: FiredTrigger): string => anonymousReasonOf(fired, 'pt-BR'))).toEqual([
            'O que você tem em Banco A passa do limite de garantia do FGC.',
            'Um título de renda fixa da carteira vence em junho de 2027.',
            'Seus FIIs são 42% do que você tem investido.',
            'Banco A concentra 25% do que você tem investido, sem contar títulos vencidos.',
            'Uma classe está em 42% da carteira, com meta de 7%.',
            'Uma categoria de gasto está 35% acima da média dos últimos 3 meses.',
            'Os gastos do último mês não deixam espaço para a meta de guardar 20% da renda.',
            'Um dos seus objetivos está atrasado.'
        ]);
    });

    it('vale nos dois idiomas, sem termo proibido e com ponto final', () => {
        for (const fired of ALL_FIRED) {
            const english: string = anonymousReasonOf(fired, 'en');
            expect(english).not.toMatch(FORBIDDEN_VOICE_TERMS.en);
            expect(english.endsWith('.')).toBe(true);
            expect(english).not.toMatch(/Tesouro IPCA\+ 2027|Mercado|Viagem|FIIs is/);
        }
    });

    it('leva o suggestMaterials a montar a sugestão com o motivo sem nome', () => {
        const fired: readonly FiredTrigger[] = [ALL_FIRED[7] as FiredTrigger];
        const suggestions: StudySuggestion[] = suggestMaterials({
            catalog: STUDY_CATALOG,
            modules: BOTH,
            fired,
            locale: 'pt-BR',
            reason: anonymousReasonOf
        });
        expect(suggestions[0]?.reason).toBe('Um dos seus objetivos está atrasado.');
    });
});

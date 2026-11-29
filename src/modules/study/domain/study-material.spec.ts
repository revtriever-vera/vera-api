import { describe, expect, it } from 'vitest';
import { STUDY_CATALOG } from './study-catalog';
import { materialView, studyMaterial, visibleMaterials } from './study-material';
import { STUDY_THEME_AREAS, StudyMaterial, StudyMaterialView, StudyTheme } from './study.types';

function themesOf(materials: readonly StudyMaterial[]): ReadonlySet<StudyTheme> {
    return new Set(materials.map((material: StudyMaterial): StudyTheme => material.theme));
}

describe('studyMaterial', () => {
    it('preenche formato página, conteúdo em pt-BR e listas vazias quando a entrada não diz', () => {
        const material: StudyMaterial = studyMaterial({
            id: 'x',
            source: 'bcb',
            url: 'https://www.bcb.gov.br/x',
            theme: 'reserva',
            checkedAt: '2026-11-28',
            keywords: ['k'],
            pt: { title: 'T', summary: 'R' },
            en: { title: 'T en', summary: 'R en' }
        });

        expect(material).toMatchObject({ format: 'page', contentLocale: 'pt-BR', triggers: [], classKeys: [], synonyms: [] });
        expect(material.texts.en.title).toBe('T en');
    });
});

describe('visibleMaterials', () => {
    it('com os dois módulos ligados, devolve o catálogo inteiro na ordem do catálogo', () => {
        expect(visibleMaterials(STUDY_CATALOG, { portfolio: true, spending: true })).toEqual(STUDY_CATALOG);
    });

    it('com Gastos desligado, tira orçamento e dívidas e mantém objetivos e reserva', () => {
        const themes: ReadonlySet<StudyTheme> = themesOf(visibleMaterials(STUDY_CATALOG, { portfolio: true, spending: false }));

        expect(themes.has('orcamento')).toBe(false);
        expect(themes.has('dividas')).toBe(false);
        expect(themes.has('objetivos')).toBe(true);
        expect(themes.has('reserva')).toBe(true);
        expect(themes.has('fiis')).toBe(true);
    });

    it('com Investimentos desligado, sobra só o que é de Gastos ou dos dois', () => {
        const themes: ReadonlySet<StudyTheme> = themesOf(visibleMaterials(STUDY_CATALOG, { portfolio: false, spending: true }));

        expect([...themes].filter((theme: StudyTheme): boolean => STUDY_THEME_AREAS[theme] === 'portfolio')).toEqual([]);
        expect(themes).toEqual(new Set(['orcamento', 'dividas', 'objetivos', 'reserva']));
    });
});

describe('materialView', () => {
    it('traz o título e o resumo do idioma pedido e mantém o idioma do conteúdo da fonte', () => {
        const material: StudyMaterial | undefined = STUDY_CATALOG.find((item: StudyMaterial): boolean => item.id === 'b3-fgc');
        if (material === undefined) {
            throw new Error('b3-fgc missing');
        }

        const view: StudyMaterialView = materialView(material, 'en');

        expect(view.title).toBe(material.texts.en.title);
        expect(view.summary).toBe(material.texts.en.summary);
        expect(view.contentLocale).toBe('pt-BR');
        expect(view).not.toHaveProperty('texts');
    });
});

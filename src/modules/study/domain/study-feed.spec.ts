import { describe, expect, it } from 'vitest';
import { STUDY_CATALOG } from './study-catalog';
import { feedOrderOf, feedProfileOf, searchStudyMaterials, StudyFeedProfile } from './study-feed';
import { studyMaterial } from './study-material';
import { StudyFacts } from './study-situation.types';
import { StudyClassKey, StudyMaterial, StudyTheme } from './study.types';

function material(id: string, theme: StudyTheme, classKeys: readonly StudyClassKey[] = []): StudyMaterial {
    return studyMaterial({
        id,
        source: 'cvm',
        url: `https://www.gov.br/investidor/${id}`,
        theme,
        classKeys,
        checkedAt: '2026-11-28',
        keywords: [id],
        pt: { title: id, summary: id },
        en: { title: id, summary: id }
    });
}

const EMPTY: StudyFacts = { portfolio: null, issuers: null, fgcGroups: null, maturities: null, spending: null, cuts: null, goals: null };

function facts(classes: readonly { systemKey: string | null; shareBps: number }[], categories: number = 0): StudyFacts {
    return {
        ...EMPTY,
        portfolio: {
            classes: classes.map((item, index: number) => ({ classId: `c${String(index)}`, displayName: 'x', targetBps: 0, ...item })),
            largestDeviation: null
        },
        spending: {
            averageMonths: 3,
            categories: Array.from({ length: categories }, () => ({ name: 'x', spentMinor: 1, averageMinor: 1, deltaBps: 0 }))
        }
    };
}

const ids = (materials: readonly StudyMaterial[]): string[] => materials.map((item: StudyMaterial): string => item.id);

describe('feedProfileOf', () => {
    it('keeps the system classes the account holds and the areas it uses', () => {
        const profile: StudyFeedProfile = feedProfileOf(
            facts(
                [
                    { systemKey: 'fii', shareBps: 4200 },
                    { systemKey: 'acoes_br', shareBps: 0 },
                    { systemKey: null, shareBps: 100 },
                    { systemKey: 'unknown', shareBps: 100 }
                ],
                2
            )
        );

        expect([...profile.heldClassKeys]).toEqual(['fii']);
        expect([...profile.usedAreas].sort()).toEqual(['portfolio', 'spending']);
    });

    it('has nothing for an account without data', () => {
        const profile: StudyFeedProfile = feedProfileOf(EMPTY);

        expect(profile.heldClassKeys.size).toBe(0);
        expect(profile.usedAreas.size).toBe(0);
    });
});

describe('feedOrderOf', () => {
    const catalog: readonly StudyMaterial[] = [
        material('orcamento', 'orcamento'),
        material('acoes', 'acoes', ['acoes_br']),
        material('reserva', 'reserva'),
        material('fii', 'fiis', ['fii']),
        material('tesouro', 'tesouro')
    ];

    it('puts the classes the account holds first, then its areas, then the catalog order', () => {
        const profile: StudyFeedProfile = { heldClassKeys: new Set(['fii']), usedAreas: new Set(['portfolio']) };

        expect(ids(feedOrderOf(catalog, profile))).toEqual(['fii', 'acoes', 'reserva', 'tesouro', 'orcamento']);
    });

    it('a spending-only account sees spending and shared themes first', () => {
        const profile: StudyFeedProfile = { heldClassKeys: new Set(), usedAreas: new Set(['spending']) };

        expect(ids(feedOrderOf(catalog, profile))).toEqual(['orcamento', 'reserva', 'acoes', 'fii', 'tesouro']);
    });

    it('keeps the catalog order without data', () => {
        expect(ids(feedOrderOf(catalog, feedProfileOf(EMPTY)))).toEqual(ids(catalog));
    });
});

describe('searchStudyMaterials', () => {
    it('finds the Tesouro Selic and the FGC materials ignoring case and accents', () => {
        expect(ids(searchStudyMaterials(STUDY_CATALOG, 'tesouro selic', 'pt-BR'))[0]).toBe('td-selic');
        expect(ids(searchStudyMaterials(STUDY_CATALOG, 'TESOURO SÉLIC', 'pt-BR'))[0]).toBe('td-selic');
        expect(ids(searchStudyMaterials(STUDY_CATALOG, 'fgc', 'pt-BR'))).toEqual(expect.arrayContaining(['b3-fgc', 'b3-fgc-escolha']));
        expect(ids(searchStudyMaterials(STUDY_CATALOG, 'FGC', 'en'))).toEqual(expect.arrayContaining(['b3-fgc', 'b3-fgc-escolha']));
    });

    it('finds nothing for a text no material mentions', () => {
        expect(searchStudyMaterials(STUDY_CATALOG, 'xyzxyz', 'pt-BR')).toEqual([]);
    });
});

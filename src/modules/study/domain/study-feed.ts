import { AppLocale } from '../../../shared/i18n/locale';
import { searchByText, SearchableText } from '../../../shared/text/text-search';
import { StudyFacts } from './study-situation.types';
import { STUDY_CLASS_KEYS, STUDY_THEME_AREAS, StudyArea, StudyClassKey, StudyMaterial } from './study.types';

export interface StudyFeedProfile {
    readonly heldClassKeys: ReadonlySet<StudyClassKey>;
    readonly usedAreas: ReadonlySet<Exclude<StudyArea, 'both'>>;
}

const CLASS_KEYS: ReadonlySet<string> = new Set<string>(STUDY_CLASS_KEYS);
const HELD_CLASS_RANK: number = 0;
const USED_AREA_RANK: number = 1;
const CATALOG_RANK: number = 2;

function isClassKey(key: string | null): key is StudyClassKey {
    return key !== null && CLASS_KEYS.has(key);
}

export function feedProfileOf(facts: StudyFacts): StudyFeedProfile {
    const held: StudyClassKey[] = (facts.portfolio?.classes ?? [])
        .filter((item): boolean => item.shareBps > 0)
        .map((item): string | null => item.systemKey)
        .filter(isClassKey);
    const usedAreas: Set<Exclude<StudyArea, 'both'>> = new Set<Exclude<StudyArea, 'both'>>();
    if ((facts.portfolio?.classes ?? []).some((item): boolean => item.shareBps > 0)) {
        usedAreas.add('portfolio');
    }
    if ((facts.spending?.categories.length ?? 0) > 0) {
        usedAreas.add('spending');
    }
    return { heldClassKeys: new Set<StudyClassKey>(held), usedAreas };
}

function rankOf(material: StudyMaterial, profile: StudyFeedProfile): number {
    if (material.classKeys.some((key: StudyClassKey): boolean => profile.heldClassKeys.has(key))) {
        return HELD_CLASS_RANK;
    }
    const area: StudyArea = STUDY_THEME_AREAS[material.theme];
    const used: boolean = area === 'both' ? profile.usedAreas.size > 0 : profile.usedAreas.has(area);
    return used ? USED_AREA_RANK : CATALOG_RANK;
}

export function feedOrderOf(materials: readonly StudyMaterial[], profile: StudyFeedProfile): StudyMaterial[] {
    return materials
        .map((material: StudyMaterial, index: number): { material: StudyMaterial; rank: number; index: number } => ({
            material,
            rank: rankOf(material, profile),
            index
        }))
        .sort((left, right): number => left.rank - right.rank || left.index - right.index)
        .map((ranked): StudyMaterial => ranked.material);
}

export function searchStudyMaterials(materials: readonly StudyMaterial[], query: string, locale: AppLocale): readonly StudyMaterial[] {
    return searchByText(
        materials,
        query,
        (material: StudyMaterial): SearchableText => ({
            id: material.id,
            keywords: material.keywords,
            synonyms: material.synonyms,
            title: material.texts[locale].title,
            body: material.texts[locale].summary
        }),
        materials.length
    );
}

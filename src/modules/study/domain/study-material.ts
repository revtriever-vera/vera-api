import { AppLocale } from '../../../shared/i18n/locale';
import {
    STUDY_CONTENT_LOCALE,
    STUDY_THEME_AREAS,
    StudyArea,
    StudyMaterial,
    StudyMaterialSpec,
    StudyMaterialView,
    StudyModules,
    StudyText
} from './study.types';

export function studyMaterial(spec: StudyMaterialSpec): StudyMaterial {
    return {
        id: spec.id,
        source: spec.source,
        url: spec.url,
        imageUrl: spec.imageUrl ?? null,
        format: spec.format ?? 'page',
        contentLocale: STUDY_CONTENT_LOCALE,
        theme: spec.theme,
        triggers: spec.triggers ?? [],
        classKeys: spec.classKeys ?? [],
        checkedAt: spec.checkedAt,
        texts: { 'pt-BR': spec.pt, en: spec.en },
        keywords: spec.keywords,
        synonyms: spec.synonyms ?? []
    };
}

function areaIsOn(area: StudyArea, modules: StudyModules): boolean {
    if (area === 'both') {
        return modules.portfolio || modules.spending;
    }
    return modules[area];
}

export function visibleMaterials(catalog: readonly StudyMaterial[], modules: StudyModules): StudyMaterial[] {
    return catalog.filter((material: StudyMaterial): boolean => areaIsOn(STUDY_THEME_AREAS[material.theme], modules));
}

export function materialView(material: StudyMaterial, locale: AppLocale): StudyMaterialView {
    const text: StudyText = material.texts[locale];
    return {
        id: material.id,
        source: material.source,
        url: material.url,
        imageUrl: material.imageUrl,
        format: material.format,
        contentLocale: material.contentLocale,
        theme: material.theme,
        triggers: material.triggers,
        classKeys: material.classKeys,
        checkedAt: material.checkedAt,
        title: text.title,
        summary: text.summary
    };
}

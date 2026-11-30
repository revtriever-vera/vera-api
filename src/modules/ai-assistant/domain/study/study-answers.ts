import { JsonObject } from '../../../../core/llm/llm.types';
import { AppLocale } from '../../../../shared/i18n/locale';
import { searchByText, SearchableText } from '../../../../shared/text/text-search';

export const LEARN_PATH: string = '/learn';
export const STUDY_MAX_RESULTS: number = 3;

export const LEARN_SCREEN_LABEL: Readonly<Record<AppLocale, string>> = { 'pt-BR': 'Aprender', en: 'Learn' };

const SOURCE_NAMES: Readonly<Record<AppLocale, Readonly<Record<string, string>>>> = {
    'pt-BR': { cvm: 'CVM', bcb: 'Banco Central', tesouro_direto: 'Tesouro Direto', b3: 'Bora Investir, da B3' },
    en: { cvm: 'CVM', bcb: 'Banco Central', tesouro_direto: 'Tesouro Direto', b3: 'Bora Investir, by B3' }
};

const NO_RESULT: string = 'no_result';
const NO_SUGGESTIONS: string = 'no_suggestions';
const PDF: string = 'pdf';

export interface StudyMaterialRef {
    readonly id: string;
    readonly source: string;
    readonly format: string;
    readonly theme: string;
    readonly title: string;
    readonly summary: string;
}

export interface SearchableMaterial extends StudyMaterialRef {
    readonly keywords: readonly string[];
    readonly synonyms: readonly string[];
}

export interface StudySuggestionRef {
    readonly reason: string;
    readonly material: StudyMaterialRef;
}

export function learnLinkOf(id: string): string {
    return `${LEARN_PATH}/${id}`;
}

export function learnRoutesOf(ids: readonly string[]): ReadonlySet<string> {
    return new Set(ids.map(learnLinkOf));
}

function sourceNameOf(source: string, locale: AppLocale): string {
    return SOURCE_NAMES[locale][source] ?? source;
}

function materialPayload(material: StudyMaterialRef, locale: AppLocale, acceptsLink: boolean): JsonObject {
    return {
        titulo: material.title,
        resumo: material.summary,
        fonte: sourceNameOf(material.source, locale),
        tema: material.theme,
        ...(material.format === PDF ? { formato: 'PDF' } : {}),
        ...(acceptsLink ? { link: learnLinkOf(material.id) } : {})
    };
}

function screenPayload(locale: AppLocale, acceptsLink: boolean): JsonObject {
    return { nome: LEARN_SCREEN_LABEL[locale], ...(acceptsLink ? { link: LEARN_PATH } : {}) };
}

function contentLanguage(locale: AppLocale): JsonObject {
    return locale === 'en' ? { idiomaDaFonte: 'pt-BR' } : {};
}

function searchableOf(material: SearchableMaterial): SearchableText {
    return {
        id: material.id,
        keywords: material.keywords,
        synonyms: material.synonyms,
        title: material.title,
        body: material.summary
    };
}

export function searchMaterials(materials: readonly SearchableMaterial[], query: string): readonly SearchableMaterial[] {
    return searchByText(materials, query, searchableOf, STUDY_MAX_RESULTS);
}

export function studySearchPayload(
    materials: readonly SearchableMaterial[],
    query: string,
    locale: AppLocale,
    acceptsLink: boolean
): JsonObject {
    const found: readonly SearchableMaterial[] = searchMaterials(materials, query);
    const screen: JsonObject = screenPayload(locale, acceptsLink);
    if (found.length === 0) {
        return { status: NO_RESULT, materiais: [], tela: screen };
    }
    return {
        materiais: found.map((material: SearchableMaterial): JsonObject => materialPayload(material, locale, acceptsLink)),
        ...contentLanguage(locale),
        tela: screen
    };
}

export function studyForMePayload(suggestions: readonly StudySuggestionRef[], locale: AppLocale, acceptsLink: boolean): JsonObject {
    const screen: JsonObject = screenPayload(locale, acceptsLink);
    if (suggestions.length === 0) {
        return { status: NO_SUGGESTIONS, sugestoes: [], tela: screen };
    }
    return {
        sugestoes: suggestions.map((suggestion: StudySuggestionRef): JsonObject => ({
            motivo: suggestion.reason,
            ...materialPayload(suggestion.material, locale, acceptsLink)
        })),
        ...contentLanguage(locale),
        tela: screen
    };
}

import { AppLocale } from '../../../shared/i18n/locale';
import { materialView, visibleMaterials } from './study-material';
import { ReasonWriter } from './study-reason';
import { FiredTrigger, STUDY_SUGGESTIONS_LIMIT, StudySuggestion } from './study-situation.types';
import { StudyClassKey, StudyMaterial, StudyModules, StudyTrigger } from './study.types';

export interface SuggestionInput {
    readonly catalog: readonly StudyMaterial[];
    readonly modules: StudyModules;
    readonly fired: readonly FiredTrigger[];
    readonly locale: AppLocale;
    readonly reason: ReasonWriter;
}

interface Candidate {
    readonly material: StudyMaterial;
    readonly triggers: ReadonlySet<StudyTrigger>;
    readonly classKeys: ReadonlySet<StudyClassKey>;
}

interface Ranked {
    readonly candidate: Candidate;
    readonly rank: number;
}

const DIVERSIFICATION_THEME: StudyMaterial['theme'] = 'diversificacao';
const BEST: number = 0;
const FALLBACK: number = 1;
const LAST_RESORT: number = 2;

function classKeyOf(fired: FiredTrigger): StudyClassKey | null {
    if (fired.trigger === 'maturity_soon' || fired.trigger === 'class_concentration') {
        return fired.classKey;
    }
    return null;
}

function candidatesOf(materials: readonly StudyMaterial[]): Candidate[] {
    return materials.map((material: StudyMaterial): Candidate => ({
        material,
        triggers: new Set<StudyTrigger>(material.triggers),
        classKeys: new Set<StudyClassKey>(material.classKeys)
    }));
}

function maturityRank(candidate: Candidate, classKey: StudyClassKey | null): number {
    if (classKey !== null && candidate.classKeys.has(classKey)) {
        return BEST;
    }
    return candidate.classKeys.size === 0 ? FALLBACK : LAST_RESORT;
}

function classRank(candidate: Candidate, classKey: StudyClassKey | null): number | null {
    if (classKey !== null && candidate.classKeys.has(classKey)) {
        return BEST;
    }
    return candidate.material.theme === DIVERSIFICATION_THEME ? FALLBACK : null;
}

function rankOf(fired: FiredTrigger, candidate: Candidate): number | null {
    if (!candidate.triggers.has(fired.trigger)) {
        return null;
    }
    if (fired.trigger === 'maturity_soon') {
        return maturityRank(candidate, fired.classKey);
    }
    if (fired.trigger === 'class_concentration') {
        return classRank(candidate, fired.classKey);
    }
    return BEST;
}

function materialFor(fired: FiredTrigger, candidates: readonly Candidate[], used: ReadonlySet<string>): StudyMaterial | null {
    const best: Ranked | null = candidates.reduce<Ranked | null>((current: Ranked | null, candidate: Candidate): Ranked | null => {
        const rank: number | null = used.has(candidate.material.id) ? null : rankOf(fired, candidate);
        return rank === null || (current !== null && current.rank <= rank) ? current : { candidate, rank };
    }, null);
    return best?.candidate.material ?? null;
}

export function suggestMaterials(input: SuggestionInput): StudySuggestion[] {
    const candidates: Candidate[] = candidatesOf(visibleMaterials(input.catalog, input.modules));
    const used: Set<string> = new Set<string>();
    const suggestions: StudySuggestion[] = [];
    for (const fired of input.fired) {
        const material: StudyMaterial | null = suggestions.length < STUDY_SUGGESTIONS_LIMIT ? materialFor(fired, candidates, used) : null;
        if (material === null) {
            continue;
        }
        used.add(material.id);
        suggestions.push({
            trigger: fired.trigger,
            classKey: classKeyOf(fired),
            reason: input.reason(fired, input.locale),
            material: materialView(material, input.locale)
        });
    }
    return suggestions;
}

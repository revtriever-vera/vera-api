import { AppContext, AppContextData } from '../../src/core/context/app-context.port';
import { AppLocale } from '../../src/shared/i18n/locale';
import { AskVeraTool } from '../../src/modules/ai-assistant/domain/ask-vera.types';
import { HELP_ROUTES } from '../../src/modules/ai-assistant/domain/help/help-catalog';
import { learnRoutesOf } from '../../src/modules/ai-assistant/domain/study/study-answers';
import { StudyForMeTool } from '../../src/modules/ai-assistant/services/tools/study-for-me.tool';
import { StudySearchTool } from '../../src/modules/ai-assistant/services/tools/study-search.tool';
import type { AccountModulesService } from '../../src/modules/identity/services/account-modules.service';
import { STUDY_CATALOG } from '../../src/modules/study/domain/study-catalog';
import { anonymousReasonOf } from '../../src/modules/study/domain/study-reason';
import { FiredTrigger, StudySuggestion } from '../../src/modules/study/domain/study-situation.types';
import { suggestMaterials } from '../../src/modules/study/domain/study-suggestions';
import { StudyMaterial } from '../../src/modules/study/domain/study.types';
import { StudyLibraryService } from '../../src/modules/study/services/study-library.service';
import type { StudySuggestionsService } from '../../src/modules/study/services/study-suggestions.service';

const BOTH_MODULES: { portfolio: boolean; spending: boolean } = { portfolio: true, spending: true };

const FIRED_FIXTURE: readonly FiredTrigger[] = [
    { trigger: 'maturity_soon', name: 'Tesouro IPCA+ 2027', maturityDate: '2027-01-15', classKey: 'rf_ipca' },
    { trigger: 'class_concentration', classKey: 'fii', shareBps: 4200 },
    { trigger: 'spending_above_average', categoryName: 'Mercado', deltaBps: 3500, averageMonths: 3 }
];

export const EVAL_ROUTES: ReadonlySet<string> = new Set<string>([
    ...HELP_ROUTES,
    ...learnRoutesOf(STUDY_CATALOG.map((material: StudyMaterial): string => material.id))
]);

export function studyTitles(): string[] {
    return STUDY_CATALOG.flatMap((material: StudyMaterial): string[] => Object.values(material.texts).map((text) => text.title));
}

class StudyEvalContext extends AppContext {
    public constructor(private readonly locale: AppLocale) {
        super();
    }

    public run<T>(_data: AppContextData, fn: () => T): T {
        return fn();
    }

    public get(): AppContextData {
        return { requestId: 'eval', locale: this.locale };
    }

    public getOrNull(): AppContextData {
        return this.get();
    }

    public enrich(): void {
        return undefined;
    }
}

export function studySearchToolOf(locale: AppLocale): AskVeraTool {
    const context: StudyEvalContext = new StudyEvalContext(locale);
    const modules: AccountModulesService = { current: () => Promise.resolve(BOTH_MODULES) } as unknown as AccountModulesService;
    return new StudySearchTool(new StudyLibraryService(modules, context), context);
}

export function studyForMeToolOf(locale: AppLocale): AskVeraTool {
    const suggestions: StudySuggestion[] = suggestMaterials({
        catalog: STUDY_CATALOG,
        modules: BOTH_MODULES,
        fired: FIRED_FIXTURE,
        locale,
        reason: anonymousReasonOf
    });
    const service: StudySuggestionsService = {
        forAssistant: () => Promise.resolve(suggestions)
    } as unknown as StudySuggestionsService;
    return new StudyForMeTool(service, new StudyEvalContext(locale));
}

export function studyToolsOf(locale: AppLocale): readonly AskVeraTool[] {
    return [studySearchToolOf(locale), studyForMeToolOf(locale)];
}

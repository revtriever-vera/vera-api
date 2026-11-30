import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { STUDY_CATALOG } from '../domain/study-catalog';
import { feedOrderOf, feedProfileOf, searchStudyMaterials } from '../domain/study-feed';
import { materialView, visibleMaterials } from '../domain/study-material';
import { StudyFacts, StudySuggestion } from '../domain/study-situation.types';
import { StudyMaterial, StudyMaterialView, StudyModules } from '../domain/study.types';
import { StudyFactsReaderService } from './study-facts-reader.service';
import { StudySuggestionsService } from './study-suggestions.service';

export type { StudyMaterialView, StudySuggestion };
export { studyMaterialSchema, studySuggestionSchema } from '../validation/study.schemas';

export interface StudyFeedReading {
    readonly suggestions: readonly StudySuggestion[];
    readonly materials: readonly StudyMaterialView[];
}

@Injectable()
export class StudyFeedService {
    public constructor(
        private readonly modules: AccountModulesService,
        private readonly facts: StudyFactsReaderService,
        private readonly suggestions: StudySuggestionsService,
        private readonly context: AppContext
    ) {}

    public async read(search: string | null): Promise<StudyFeedReading> {
        const modules: StudyModules = await this.modules.current();
        const locale: AppLocale = this.context.get().locale;
        const visible: StudyMaterial[] = visibleMaterials(STUDY_CATALOG, modules);
        const viewOf = (material: StudyMaterial): StudyMaterialView => materialView(material, locale);
        if (search !== null) {
            return { suggestions: [], materials: searchStudyMaterials(visible, search, locale).map(viewOf) };
        }
        const facts: StudyFacts = await this.facts.read(modules);
        return {
            suggestions: this.suggestions.fromFacts(modules, facts),
            materials: feedOrderOf(visible, feedProfileOf(facts)).map(viewOf)
        };
    }
}

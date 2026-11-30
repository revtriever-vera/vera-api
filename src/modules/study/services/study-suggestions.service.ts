import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { STUDY_CATALOG } from '../domain/study-catalog';
import { FiredTrigger, StudyFacts, StudySuggestion } from '../domain/study-situation.types';
import { suggestMaterials } from '../domain/study-suggestions';
import { anonymousReasonOf, reasonOf, ReasonWriter } from '../domain/study-reason';
import { firedTriggers } from '../domain/study-triggers';
import { StudyModules, StudyTrigger } from '../domain/study.types';
import { StudyFactsReaderService } from './study-facts-reader.service';
import { StudyLogService } from './study-log.service';

export type { StudySuggestion };

@Injectable()
export class StudySuggestionsService {
    public constructor(
        private readonly modules: AccountModulesService,
        private readonly facts: StudyFactsReaderService,
        private readonly context: AppContext,
        private readonly logs: StudyLogService
    ) {}

    public async forAccount(): Promise<StudySuggestion[]> {
        return this.suggest(reasonOf);
    }

    /** As mesmas sugestões, com o motivo sem nome digitado pela pessoa, para o copiloto mandar ao modelo. */
    public async forAssistant(): Promise<StudySuggestion[]> {
        return this.suggest(anonymousReasonOf);
    }

    public fromFacts(modules: StudyModules, facts: StudyFacts): StudySuggestion[] {
        return this.suggestFrom(modules, facts, reasonOf).suggestions;
    }

    private async suggest(reason: ReasonWriter): Promise<StudySuggestion[]> {
        const startedAt: number = performance.now();
        const modules: StudyModules = await this.modules.current();
        const facts: StudyFacts = await this.facts.read(modules);
        const { fired, suggestions } = this.suggestFrom(modules, facts, reason);
        this.logs.suggested(
            fired.map((item: FiredTrigger): StudyTrigger => item.trigger),
            suggestions.length,
            Math.round(performance.now() - startedAt)
        );
        return suggestions;
    }

    private suggestFrom(
        modules: StudyModules,
        facts: StudyFacts,
        reason: ReasonWriter
    ): { readonly fired: FiredTrigger[]; readonly suggestions: StudySuggestion[] } {
        const fired: FiredTrigger[] = firedTriggers(facts);
        const suggestions: StudySuggestion[] = suggestMaterials({
            catalog: STUDY_CATALOG,
            modules,
            fired,
            locale: this.context.get().locale,
            reason
        });
        return { fired, suggestions };
    }
}

import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../../core/context/app-context.port';
import { AppLocale } from '../../../../shared/i18n/locale';
import { StudySuggestion, StudySuggestionsService } from '../../../study/services/study-suggestions.service';
import { ASK_VERA_FEATURE, ASK_VERA_TOOL_KINDS, AskVeraToolCall, AskVeraToolKind, AskVeraToolOutput } from '../../domain/ask-vera.types';
import { studyForMePayload } from '../../domain/study/study-answers';
import { noInputSchema } from '../../validation/ask-vera-tools.schemas';
import { AskVeraToolPort, PaidFeature } from '../ask-vera-tool.port';

export const STUDY_FOR_ME_TOOL: string = 'study_for_me';

@Injectable()
export class StudyForMeTool extends AskVeraToolPort {
    public readonly name: string = STUDY_FOR_ME_TOOL;
    public readonly feature: PaidFeature = ASK_VERA_FEATURE;
    public readonly kind: AskVeraToolKind = ASK_VERA_TOOL_KINDS.read;
    public readonly inputSchema: typeof noInputSchema = noInputSchema;

    public constructor(
        private readonly suggestions: StudySuggestionsService,
        private readonly context: AppContext
    ) {
        super();
    }

    public description(locale: AppLocale): string {
        return locale === 'pt-BR'
            ? 'Até 3 materiais da biblioteca de estudo escolhidos pelo que a carteira e os gastos da pessoa mostram hoje, cada um com o motivo em uma frase, a fonte e o link da tela Aprender. Use quando a pessoa perguntar o que deveria estudar ou ler.'
            : "Up to 3 study library materials picked by what the person's portfolio and spending show today, each with the reason in one sentence, the source and the link to the Learn screen. Use when the person asks what they should study or read.";
    }

    public async run(_input: unknown, call: AskVeraToolCall): Promise<AskVeraToolOutput> {
        const suggestions: StudySuggestion[] = await this.suggestions.forAssistant();
        return { payload: studyForMePayload(suggestions, this.context.get().locale, call.acceptsLink) };
    }
}

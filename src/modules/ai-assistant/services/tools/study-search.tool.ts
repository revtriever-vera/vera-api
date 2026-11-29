import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../../core/context/app-context.port';
import { AppLocale } from '../../../../shared/i18n/locale';
import { StudyLibraryItem, StudyLibraryService } from '../../../study/services/study-library.service';
import {
    ASK_VERA_HELP_FEATURE,
    ASK_VERA_TOOL_KINDS,
    AskVeraToolCall,
    AskVeraToolKind,
    AskVeraToolOutput
} from '../../domain/ask-vera.types';
import { studySearchPayload } from '../../domain/study/study-answers';
import { StudySearchInput, studySearchInputSchema } from '../../validation/ask-vera-tools.schemas';
import { AskVeraToolFeature, AskVeraToolPort } from '../ask-vera-tool.port';

export const STUDY_SEARCH_TOOL: string = 'study_search';

@Injectable()
export class StudySearchTool extends AskVeraToolPort {
    public readonly name: string = STUDY_SEARCH_TOOL;
    public readonly feature: AskVeraToolFeature = ASK_VERA_HELP_FEATURE;
    public readonly kind: AskVeraToolKind = ASK_VERA_TOOL_KINDS.read;
    public readonly inputSchema: typeof studySearchInputSchema = studySearchInputSchema;

    public constructor(
        private readonly library: StudyLibraryService,
        private readonly context: AppContext
    ) {
        super();
    }

    public description(locale: AppLocale): string {
        return locale === 'pt-BR'
            ? 'Busca na biblioteca de estudo da Vera (material público da CVM, do Banco Central, do Tesouro Direto e da B3) um assunto de finanças que a pessoa quer entender. Devolve até 3 materiais com título, resumo, fonte, tema e o link da tela Aprender. Não usa dados da conta.'
            : "Searches Vera's study library (public material from CVM, Banco Central, Tesouro Direto and B3) for a finance subject the person wants to understand. Returns up to 3 materials with title, summary, source, theme and the link to the Learn screen. Uses no account data.";
    }

    public async run(input: unknown, call: AskVeraToolCall): Promise<AskVeraToolOutput> {
        const parsed: StudySearchInput = studySearchInputSchema.parse(input);
        const materials: StudyLibraryItem[] = await this.library.visible();
        return { payload: studySearchPayload(materials, parsed.query, this.context.get().locale, call.acceptsLink) };
    }
}

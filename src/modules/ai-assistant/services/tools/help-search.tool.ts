import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../../core/context/app-context.port';
import { JsonObject } from '../../../../core/llm/llm.types';
import { AppLocale } from '../../../../shared/i18n/locale';
import { CurrentUserService } from '../../../identity/services/current-user.service';
import { hasRole } from '../../../identity/services/role-rank';
import { ASK_VERA_HELP_FEATURE, ASK_VERA_TOOL_KINDS, AskVeraToolKind, AskVeraToolOutput } from '../../domain/ask-vera.types';
import { helpCatalogFor } from '../../domain/help/help-audio';
import { AiConsentService } from '../ai-consent.service';
import { helpSearchPayload } from '../../domain/help/help-answers';
import { HelpEntry } from '../../domain/help/help.types';
import { helpSearchInputSchema, HelpSearchInput } from '../../validation/ask-vera-tools.schemas';
import { WhatsAppAudioService } from '../../../whatsapp/services/whatsapp-audio.service';
import { AskVeraToolFeature, AskVeraToolPort } from '../ask-vera-tool.port';

@Injectable()
export class HelpSearchTool extends AskVeraToolPort {
    public readonly name: string = 'help_search';
    public readonly feature: AskVeraToolFeature = ASK_VERA_HELP_FEATURE;
    public readonly kind: AskVeraToolKind = ASK_VERA_TOOL_KINDS.read;
    public readonly inputSchema: typeof helpSearchInputSchema = helpSearchInputSchema;

    public constructor(
        private readonly context: AppContext,
        private readonly users: CurrentUserService,
        private readonly audio: WhatsAppAudioService,
        private readonly consent: AiConsentService
    ) {
        super();
    }

    public description(locale: AppLocale): string {
        return locale === 'pt-BR'
            ? 'Busca no catálogo de ajuda do produto (o que cada tela faz, como fazer tarefas comuns, o que é Free e Premium, o que a Vera não faz). Devolve até 3 entradas com texto, passos e o link da tela; a tela que o papel da pessoa não abre volta com semAcesso e o papel que a abre, sem link. Não usa dados da conta.'
            : 'Searches the product help catalog (what each screen does, how to do common tasks, what is Free and Premium, what Vera does not do). Returns up to 3 entries with text, steps and the screen link; a screen the person role cannot open comes back with semAcesso and the role that opens it, with no link. Uses no account data.';
    }

    public async run(input: unknown): Promise<AskVeraToolOutput> {
        const parsed: HelpSearchInput = helpSearchInputSchema.parse(input);
        const role: string = (await this.users.require()).role;
        const catalog: readonly HelpEntry[] = helpCatalogFor((await this.consent.policy()).unified, await this.audio.invited());
        const payload: JsonObject = helpSearchPayload(catalog, parsed.query, this.context.get().locale, (min): boolean =>
            hasRole(role, min ?? 'viewer')
        );
        return { payload };
    }
}

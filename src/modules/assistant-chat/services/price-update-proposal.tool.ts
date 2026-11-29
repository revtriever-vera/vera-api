import { z, ZodTypeAny } from 'zod';
import { JsonObject } from '../../../core/llm/llm.types';
import { AppLocale } from '../../../shared/i18n/locale';
import { ASK_VERA_HELP_FEATURE, ASK_VERA_TOOL_KINDS } from '../../ai-assistant/services/ask-vera.service';
import { AskVeraToolFeature, AskVeraToolKind, AskVeraToolOutput, AskVeraToolPort } from '../../ai-assistant/services/ask-vera-tool.port';
import { MANUAL_PRICE_UPDATE_TOOL } from '../../investment-import/services/investment-import-assistant.service';

export class PriceUpdateProposalTool extends AskVeraToolPort {
    public readonly name: string = MANUAL_PRICE_UPDATE_TOOL;
    public readonly feature: AskVeraToolFeature = ASK_VERA_HELP_FEATURE;
    public readonly kind: AskVeraToolKind = ASK_VERA_TOOL_KINDS.proposal;
    public readonly inputSchema: ZodTypeAny = z.object({}).strict();

    public constructor(
        private readonly summary: string,
        private readonly payload: JsonObject
    ) {
        super();
    }

    public description(locale: AppLocale): string {
        return locale === 'pt-BR'
            ? 'Propõe atualizar os preços dos ativos que a pessoa já tem pelo print que ela anexou. Não recebe nada e não devolve ativos nem preços: a pessoa confere os preços lidos e confirma no cartão, e quem grava é o sistema. Nunca diga que atualizou.'
            : 'Proposes updating the prices of the assets the person already holds from the print they attached. It takes nothing and returns no assets or prices: the person checks the prices read and confirms on the card, and the system saves them. Never say they were updated.';
    }

    public run(_input: unknown): Promise<AskVeraToolOutput> {
        return Promise.resolve({ payload: { status: 'proposed' }, proposal: { summary: this.summary, payload: this.payload } });
    }
}

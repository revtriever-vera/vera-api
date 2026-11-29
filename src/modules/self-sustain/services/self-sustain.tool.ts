import { Injectable } from '@nestjs/common';
import { z, ZodTypeAny } from 'zod';
import { AppContext } from '../../../core/context/app-context.port';
import { AskVeraToolOutput, AskVeraToolPort, PaidFeature } from '../../ai-assistant/services/ask-vera-tool.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { Sustain, SustainReaderService } from './sustain-reader.service';
import { SustainLogService } from './sustain-log.service';
import { SustainProjection, SustainProjectionService } from './sustain-projection.service';
import { SustainTextService } from './sustain-text.service';

type ToolKind = AskVeraToolPort['kind'];

export const SELF_SUSTAIN_TOOL: string = 'self_sustain';

@Injectable()
export class SelfSustainTool extends AskVeraToolPort {
    public readonly name: string = SELF_SUSTAIN_TOOL;
    public readonly feature: PaidFeature = 'whatsapp';
    public readonly kind: ToolKind = 'direct';
    public readonly inputSchema: ZodTypeAny = z.object({});

    public constructor(
        private readonly reader: SustainReaderService,
        private readonly projections: SustainProjectionService,
        private readonly texts: SustainTextService,
        private readonly logs: SustainLogService,
        private readonly context: AppContext
    ) {
        super();
    }

    public description(locale: AppLocale): string {
        return locale === 'pt-BR'
            ? 'Responde, com a conta pronta, quanto os investimentos da pessoa já sustentam dos gastos (regra dos 4% ao ano), os proventos dos últimos 12 meses e o ano em que cobrem 100% dos gastos no ritmo de aporte. Use quando ela perguntar quanto falta para viver de renda, se os dividendos ou proventos pagam as contas, ou quando os investimentos pagam os gastos.'
            : 'Answers, with the math done, how much of the person’s spending their investments already sustain (4% a year rule), the investment income of the last 12 months and the year they cover 100% of spending at the contribution pace. Use when they ask how far they are from living off their investments, whether dividends pay the bills, or when their investments pay their spending.';
    }

    public async run(): Promise<AskVeraToolOutput> {
        const sustain: Sustain = await this.reader.read();
        const projection: SustainProjection = await this.projections.project(sustain, null);
        this.logs.computed(sustain);
        this.logs.projected(projection);
        return { payload: {}, text: this.texts.answer(sustain, projection, this.context.get().locale) };
    }
}

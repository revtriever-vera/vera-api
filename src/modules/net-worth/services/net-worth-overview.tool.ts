import { Injectable } from '@nestjs/common';
import { z, ZodTypeAny } from 'zod';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { AppLocale } from '../../../shared/i18n/locale';
import { AiContextBuilderService } from '../../ai-assistant/services/ai-context-builder.service';
import { AskVeraToolOutput, AskVeraToolPort, PaidFeature } from '../../ai-assistant/services/ask-vera-tool.port';
import { NetWorthOverview, NetWorthReaderService } from './net-worth-reader.service';

type ToolKind = AskVeraToolPort['kind'];

export const NET_WORTH_OVERVIEW_TOOL: string = 'net_worth_overview';

@Injectable()
export class NetWorthOverviewTool extends AskVeraToolPort {
    public readonly name: string = NET_WORTH_OVERVIEW_TOOL;
    public readonly feature: PaidFeature = 'whatsapp';
    public readonly kind: ToolKind = 'read';
    public readonly inputSchema: ZodTypeAny = z.object({});

    public constructor(
        private readonly reader: NetWorthReaderService,
        private readonly builder: AiContextBuilderService
    ) {
        super();
    }

    public description(locale: AppLocale): string {
        return locale === 'pt-BR'
            ? 'Patrimônio líquido da pessoa, o mesmo número da página Patrimônio: o que ela tem (total investido mais os bens informados, como FGTS, imóvel, carro e previdência), o que ela deve (financiamentos, empréstimos, cartão parcelado) e cada item com tipo, valor, data em que foi informado, se está desatualizado e se é estimado. Use quando ela perguntar quanto tem, qual é o patrimônio ou quanto deve. Só lê: cadastrar ou atualizar um item é na página Patrimônio.'
            : 'The person’s net worth, the same number as the Net worth page: what they have (total invested plus the informed assets, such as FGTS, real estate, car and pension), what they owe (mortgages, loans, card installments) and each item with type, value, the date it was informed, whether it is out of date and whether it is estimated. Use when they ask how much they have, what their net worth is or how much they owe. Read only: adding or updating an item is done on the Net worth page.';
    }

    public async run(): Promise<AskVeraToolOutput> {
        const overview: NetWorthOverview = await this.reader.overview(ANY_HOLDER);
        return this.builder.netWorth(overview);
    }
}

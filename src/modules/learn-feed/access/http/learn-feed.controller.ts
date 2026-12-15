import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { holderFilterOf } from '../../../../shared/holder/holder-filter';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { LearnFeedApplication } from '../../application/learn-feed.application';
import { LearnFeedQueryDto, LearnFeedResponse, learnFeedQuerySchema, learnFeedResponseSchema } from '../../validation/learn-feed.schemas';

const FEED_EXAMPLE: LearnFeedResponse = {
    notice: 'Isto não é uma recomendação de compra ou venda.',
    items: [
        {
            type: 'study',
            id: 'b3-fiis',
            source: 'b3',
            url: 'https://borainvestir.b3.com.br/tipos-de-investimentos/o-que-sao-fiis-veja-como-investir-no-setor-de-imoveis/',
            imageUrl:
                'https://cdn.borainvestir.b3.com.br/borainvestir/2022/07/28163214/fundos-imobiliarios-investindo-no-setor-de-imoveis-fii-.jpg',
            format: 'page',
            contentLocale: 'pt-BR',
            theme: 'fiis',
            triggers: ['class_concentration'],
            classKeys: ['fii'],
            checkedAt: '2026-11-28',
            title: 'O que são FIIs',
            summary: 'Fundos de tijolo e de papel, rendimento mensal e o que olhar antes de comprar a cota.',
            suggestion: { trigger: 'class_concentration', classKey: 'fii', reason: 'Seus FIIs são 42% do que você tem investido.' }
        },
        {
            type: 'document',
            id: '0199b5b8-1c2d-7000-8000-000000000031',
            date: '2026-11-27T21:10:00.000Z',
            assetId: '0199b5b8-1c2d-7000-8000-000000000012',
            symbol: 'XPLG11',
            assetName: 'XP Log FII',
            logoUrl: 'https://icons.brapi.dev/icons/XPLG11.svg',
            kind: 'income',
            category: 'monthly_report',
            title: 'Informe mensal',
            summary: 'O fundo distribuiu R$ 0,78 por cota e a vacância ficou em 4%.',
            summaryAvailable: true,
            weightLine: 'XPLG11 é 8% da sua carteira.',
            documentUrl: 'https://fnet.bmfbovespa.com.br/fnet/publico/exibirDocumento?id=100',
            source: 'b3_fnet'
        }
    ],
    nextCursor: 'eyJ2ZXJzaW9uIjoxfQ'
};

@ApiTags('learn-feed')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@RequiresRole('viewer')
@Controller('learn')
export class LearnFeedController {
    public constructor(private readonly feed: LearnFeedApplication) {}

    @Get('feed')
    @ApiOperation({
        summary: 'Learn feed: documents of the assets held and study materials, newest first',
        description:
            'One page of the Learn screen. On the first page of all and study without search, up to 3 study materials suggested for the ' +
            'state of the account come first, with the reason. Then the official documents about the assets the account holds today ' +
            '(the whole history Vera keeps, a resend of the same document on the same day once), newest first, with one study material ' +
            'after every 4 of them; when they run out the remaining materials follow. A suggested material does not come back. With ' +
            '`q` the documents, materials and posts that match, in the same rhythm, without suggestions. `filter=assets` brings only ' +
            'the documents, `filter=study` only suggestions and materials. With `holder` the documents follow the portfolio of that ' +
            'holder. With Investments turned off there are no documents and the Investments materials are left out. Page with ' +
            '`nextCursor`, null at the end. Available on every plan.'
    })
    @ApiZodQuery(learnFeedQuerySchema)
    @ApiZodResponse({ status: 200, description: 'One page of the feed', schema: learnFeedResponseSchema, example: FEED_EXAMPLE })
    @ApiProblemResponse({
        status: 400,
        description:
            'Invalid query (zod validation details in meta.errors) or a cursor this endpoint did not issue (learn_feed.invalid_cursor)',
        example: { type: 'learn_feed.invalid_cursor', title: 'InvalidLearnFeedCursorError', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async feedOf(@Query() query: LearnFeedQueryDto): Promise<LearnFeedResponse> {
        return this.feed.page({
            cursor: query.cursor ?? null,
            limit: query.limit,
            search: query.q,
            filter: query.filter,
            holder: holderFilterOf(query.holder)
        });
    }
}

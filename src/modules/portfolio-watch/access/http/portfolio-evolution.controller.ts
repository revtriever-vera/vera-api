import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { PortfolioEvolutionApplication } from '../../application/portfolio-evolution.application';
import {
    EvolutionQueryDto,
    EvolutionResponse,
    evolutionQueryFieldsSchema,
    evolutionResponseSchema
} from '../../validation/portfolio-evolution.schemas';

const CLASS_ID: string = '0199b5b8-1c2d-7000-8000-000000000021';

const EVOLUTION_EXAMPLE: EvolutionResponse = {
    baseCurrency: 'BRL',
    status: 'ready',
    classes: [{ classId: CLASS_ID, systemKey: 'acoes_br', name: null, displayName: 'Ações', colorKey: 'class-1', sortOrder: 1 }],
    points: [
        {
            kind: 'month',
            month: '2026-10',
            date: '2026-09-30',
            totalMinor: 1_000_000,
            byClass: [{ classId: CLASS_ID, valueMinor: 1_000_000, shareBps: 10000 }],
            contributionMinor: 1_000_000,
            contributionByClass: [{ classId: CLASS_ID, contributionMinor: 1_000_000 }],
            appreciationMinor: 0,
            incomeMinor: 0,
            quality: { estimatedShareBps: 10000, missingCount: 0, notClosingCount: 0 }
        },
        {
            kind: 'today',
            month: null,
            date: '2026-11-28',
            totalMinor: 1_150_000,
            byClass: [{ classId: CLASS_ID, valueMinor: 1_150_000, shareBps: 10000 }],
            contributionMinor: 100_000,
            contributionByClass: [{ classId: CLASS_ID, contributionMinor: 100_000 }],
            appreciationMinor: 50_000,
            incomeMinor: 4_000,
            quality: { estimatedShareBps: 0, missingCount: 0, notClosingCount: 0 }
        }
    ],
    period: {
        fromDate: '2026-09-30',
        toDate: '2026-11-28',
        startMinor: 1_000_000,
        endMinor: 1_150_000,
        contributionMinor: 100_000,
        appreciationMinor: 50_000,
        incomeMinor: 4_000,
        contributionByClass: [{ classId: CLASS_ID, contributionMinor: 100_000 }]
    },
    ranking: [
        {
            classId: CLASS_ID,
            startMinor: 1_000_000,
            endMinor: 1_150_000,
            variationMinor: 150_000,
            contributionMinor: 100_000,
            appreciationMinor: 50_000,
            startShareBps: 10000,
            endShareBps: 10000
        }
    ],
    firstContribution: { month: '2026-09', totalMinor: 1_100_000 }
};

@ApiTags('portfolio')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('portfolio')
export class PortfolioEvolutionController {
    public constructor(private readonly evolution: PortfolioEvolutionApplication) {}

    @Get('evolution')
    @ApiOperation({
        summary: 'Evolution of the net worth, month by month',
        description:
            'One point per monthly photo of the account (live, rebuilt from the operations or priced by a B3 report) and a last ' +
            'point with the value of the overview today. Every point carries the value by class (the class of today), the net ' +
            'contribution since the previous point, the appreciation (change minus contribution, income included) and how much of ' +
            'the value is estimated or has no price; holdings without price stay out of the value and of the contribution, so ' +
            'every point closes to the cent. Also returns the totals of the window, the classes ranked by variation and the ' +
            'contributions since the first one. Reading an account whose history was never rebuilt asks for the rebuild and ' +
            'answers `building`. Amounts are integers in minor units of the base currency; shares are basis points.'
    })
    @ApiZodQuery(evolutionQueryFieldsSchema)
    @ApiZodResponse({
        status: 200,
        description: 'Evolution of the company net worth',
        schema: evolutionResponseSchema,
        example: EVOLUTION_EXAMPLE
    })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid query: a month outside YYYY-MM or `from` after `to` (zod validation details in meta.errors)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async read(@Query() query: EvolutionQueryDto): Promise<EvolutionResponse> {
        return this.evolution.read(query);
    }
}

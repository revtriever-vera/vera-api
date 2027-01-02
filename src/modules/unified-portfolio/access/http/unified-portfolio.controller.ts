import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse, ProblemDoc } from '../../../../core/http/api-problem.decorator';
import { ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { UnifiedPortfolioApplication } from '../../application/unified-portfolio.application';
import { UnifiedPortfolioResponse, unifiedPortfolioResponseSchema } from '../../validation/unified-portfolio.schemas';

const UNAUTHORIZED: ProblemDoc = {
    status: 401,
    description: 'Missing or invalid access token (identity.unauthorized)',
    example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
};

@ApiTags('portfolio')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('portfolio')
export class UnifiedPortfolioController {
    public constructor(private readonly portfolio: UnifiedPortfolioApplication) {}

    @Get('unified')
    @RequiresRole('viewer')
    @Header('Cache-Control', 'no-store')
    @ApiOperation({
        summary: 'Read the unified portfolio grouped without double-counting',
        description:
            'Joins quoted positions, fixed income titles and reported balances into five investment groups in BRL. Each investment ' +
            'counts once: a balance replacing a position or title suppresses it in the sum, and an active group total suppresses all ' +
            'holdings of that group while listing every superseded item. Net worth items (property, debt, FGTS, pensions) stay out. ' +
            'FGC exposure includes eligible BRL balances and outstanding titles by holder and financial group. ' +
            'Corrections keep the title holder. Unassigned items count toward the sole named holder when there is exactly one, ' +
            'otherwise they form a separate whole-account group.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'Unified portfolio in BRL grouped into the five investment groups',
        schema: unifiedPortfolioResponseSchema
    })
    @ApiProblemResponse(UNAUTHORIZED)
    public async read(): Promise<UnifiedPortfolioResponse> {
        return this.portfolio.read();
    }
}

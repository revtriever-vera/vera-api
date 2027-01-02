import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse, ProblemDoc } from '../../../../core/http/api-problem.decorator';
import { ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { GroupContributionApplication } from '../../application/group-contribution.application';
import {
    GroupContributionQueryDto,
    groupContributionQuerySchema,
    GroupContributionResponse,
    groupContributionResponseSchema
} from '../../validation/group-targets.schemas';

const INVALID: ProblemDoc = {
    status: 400,
    description: 'Invalid amountMinor: must be an integer from 1 to 100,000,000,000',
    example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
};
const UNAUTHORIZED: ProblemDoc = {
    status: 401,
    description: 'Missing or invalid access token (identity.unauthorized)',
    example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
};

@ApiTags('portfolio')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('portfolio/contributions')
export class GroupContributionController {
    public constructor(private readonly contributions: GroupContributionApplication) {}

    @Get('groups')
    @RequiresRole('viewer')
    @Header('Cache-Control', 'no-store')
    @ApiOperation({
        summary: 'Compute where a new contribution goes by investment group',
        description:
            'Distributes an optional BRL contribution across the five investment groups using the unified portfolio and the user chosen ' +
            'group split, with before and after shares and no specific assets. Goals do not alter the calculation. Without amountMinor, ' +
            'returns only the group farthest below target. Returns missing_split until the user saves a split, or uncertain_balances ' +
            'identifying every item that awaits confirmation or lacks a quote or exchange rate.'
    })
    @ApiZodQuery(groupContributionQuerySchema)
    @ApiZodResponse({ status: 200, description: 'Group contribution plan or blocking state', schema: groupContributionResponseSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    public async plan(@Query() query: GroupContributionQueryDto): Promise<GroupContributionResponse> {
        return this.contributions.plan(query.amountMinor ?? null);
    }
}

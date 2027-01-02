import { Body, Controller, Header, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse, ProblemDoc } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { RateLimit, RateLimitSubject } from '../../../../core/throttle/rate-limit.decorator';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { GroupContributionApplication } from '../../application/group-contribution.application';
import {
    GroupContributionRequestDto,
    groupContributionRequestSchema,
    GroupContributionResponse,
    groupContributionResponseSchema
} from '../../validation/group-targets.schemas';

const PLANS_PER_MINUTE: number = 60;
const ONE_MINUTE_SECONDS: number = 60;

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
const TOO_MANY: ProblemDoc = {
    status: 429,
    description: 'More than 60 requests in a minute for the company',
    example: { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 }
};

@ApiTags('portfolio')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('portfolio/contributions')
export class GroupContributionController {
    public constructor(private readonly contributions: GroupContributionApplication) {}

    @Post('groups')
    @RequiresRole('viewer')
    @HttpCode(HttpStatus.OK)
    @Header('Cache-Control', 'no-store')
    @RateLimit({
        key: 'contribution-groups',
        limit: PLANS_PER_MINUTE,
        windowSeconds: ONE_MINUTE_SECONDS,
        identify: (subject: RateLimitSubject): string | null => subject.companyId ?? null
    })
    @ApiOperation({
        summary: 'Compute where a new contribution goes by investment group',
        description:
            'Distributes an optional BRL contribution across the five investment groups using the unified portfolio and the user chosen ' +
            'group split, with before and after shares and no specific assets. Nothing is stored. Goals do not alter the calculation. ' +
            'Without amountMinor, returns group_only with only priorityGroup. Returns missing_split until the user saves a split, or ' +
            'uncertain_balances identifying every item that awaits confirmation or lacks a quote, exchange rate or index.'
    })
    @ApiZodBody(groupContributionRequestSchema)
    @ApiZodResponse({ status: 200, description: 'Group contribution plan or blocking state', schema: groupContributionResponseSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(TOO_MANY)
    public async plan(@Body() body: GroupContributionRequestDto): Promise<GroupContributionResponse> {
        return this.contributions.plan(body.amountMinor ?? null);
    }
}

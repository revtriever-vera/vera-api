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
    groupContributionResponseSchema,
    RegisterGroupContributionBodyDto,
    registerGroupContributionBodySchema,
    RegisterGroupContributionResponse,
    registerGroupContributionResponseSchema
} from '../../validation/group-targets.schemas';

const PLANS_PER_MINUTE: number = 60;
const ONE_MINUTE_SECONDS: number = 60;

const INVALID: ProblemDoc = {
    status: 400,
    description: 'Invalid payload (zod validation details in meta.errors)',
    example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
};
const UNAUTHORIZED: ProblemDoc = {
    status: 401,
    description: 'Missing or invalid access token (identity.unauthorized)',
    example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
};
const FORBIDDEN: ProblemDoc = {
    status: 403,
    description: 'An editor or owner is required (members.forbidden_role)',
    example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
};
const REGISTER_CONFLICT: ProblemDoc = {
    status: 409,
    description:
        'The portfolio or group split changed since the plan was computed (contribution.plan_changed), the requestId was already ' +
        'used with a different body (contribution.request_id_conflict), or the balances for requestId were already undone or ' +
        'superseded (contribution.request_already_used)',
    example: { type: 'contribution.plan_changed', title: 'GroupContributionPlanChangedError', status: 409 }
};
const REGISTER_UNPROCESSABLE: ProblemDoc = {
    status: 422,
    description:
        'Per-group amounts do not sum to amountMinor (contribution.allocations_amount_mismatch), no group split is saved ' +
        '(contribution.missing_split), uncertain or unpriced items block the plan (contribution.uncertain_balances), or valueDate ' +
        'is after today in the company time zone (investment_balances.date_in_future)',
    example: { type: 'contribution.missing_split', title: 'GroupContributionMissingSplitError', status: 422 }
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

    @Post('groups/register')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @Header('Cache-Control', 'no-store')
    @ApiOperation({
        summary: 'Register a group contribution as investment balances',
        description:
            'Recalculates the group contribution plan under the per-company balance lock and verifies that totalBeforeMinor and the ' +
            'submitted allocations sum to amountMinor and still match the current portfolio and split. Records one contribution-sourced ' +
            'balance per funded group in a single batch and returns the undo handle for POST /investment-balances/undo without creating ' +
            'assets or spending transactions. Idempotent per (companyId, requestId): repeating the same body returns the original ' +
            'handle; a different body answers 409 request_id_conflict; repeating after undo, correction or replacement answers 409 ' +
            'request_already_used.'
    })
    @ApiZodBody(registerGroupContributionBodySchema)
    @ApiZodResponse({
        status: 200,
        description: 'Batch undo identifiers to pass unchanged to POST /investment-balances/undo',
        schema: registerGroupContributionResponseSchema
    })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    @ApiProblemResponse(REGISTER_CONFLICT)
    @ApiProblemResponse(REGISTER_UNPROCESSABLE)
    public async register(@Body() body: RegisterGroupContributionBodyDto): Promise<RegisterGroupContributionResponse> {
        return this.contributions.register(body);
    }
}

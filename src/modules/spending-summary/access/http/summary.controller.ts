import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { SummaryApplication } from '../../application/summary.application';
import { ConfirmationResult } from '../../domain/month-coverage.types';
import { MonthlyPlanResult } from '../../domain/monthly-plan.types';
import {
    ConfirmationChangeDto,
    confirmationChangeSchema,
    confirmationResultSchema,
    MonthlyPlanChangeDto,
    monthlyPlanChangeSchema,
    monthlyPlanResultSchema
} from '../../validation/monthly-surplus.schemas';
import { MonthlySummary } from '../../domain/spending-summary.types';
import { monthlySummarySchema, SummaryQueryDto, summaryQuerySchema } from '../../validation/spending-summary.schemas';

const SUMMARY_DESCRIPTION: string =
    'Monthly summary computed on demand from the transactions, in BRL and integer cents (accounts in another currency are left out and ' +
    'counted in `excludedCurrencyCount`). Without `month`, returns the last closed month in the company timezone. ' +
    'Formulas: `spentMinor` of an expense category is minus the sum of its transactions in the month (a refund reduces it). ' +
    '`uncategorizedMinor` is minus the sum of the outflows without category; inflows without category are neither income nor expense ' +
    '(`uncategorizedInflowMinor`). `expensesMinor` = sum of `spentMinor` + `uncategorizedMinor`. `income.minor` is the sum of the `income` ' +
    'transactions (mode `transactions`) or `declaredIncomeMinor` (mode `declared`). `savedMinor` = income - expenses. ' +
    '`savingsRateBps` = round(saved * 10000 / income), half up, null when income is 0. `goal.minor` = round(income * goal.bps / 10000). ' +
    '`gapMinor` = max(0, goal - saved). `fixedMinor` and `flexibleMinor` sum `spentMinor` by flexibility; `fixedShareBps` = fixed / income. ' +
    '`transfersOutMinor` is the outflow of `transfer` categories (card bill payments, investments, own transfers), informative only. ' +
    'The average of a category is the mean of `spentMinor` over the 3 calendar months before `month` that have at least one transaction ' +
    '(`averageMonths` = how many entered; `averageMinor` and `deltaBps` are null with 0). `deltaBps` = round((spent - average) * 10000 / average) ' +
    'when average > 0; with average 0 and spent > 0 it is null and `isNew` is true. `categories` lists expense categories with spending or ' +
    'average, by `spentMinor` descending then `position`. `incomeCategories` carries the received amount in `spentMinor`, without average. ' +
    'Sample transactions count. A future month or a malformed one returns 422. ' +
    'With includeSurplus=true the separate surplus excludes samples when real data exists, reconciles card statements, reports missing ' +
    'evidence, returns declared and statement income separately and includes the explicit savings goal in BRL cents when defined.';

const INVALID_INPUT: Record<string, unknown> = { type: 'validation_failed', title: 'ZodValidationException', status: 400 };
const UNAUTHORIZED: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const FORBIDDEN: Record<string, unknown> = { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 };
const PLAN_CONFLICT: Record<string, unknown> = {
    type: 'summary.monthly_plan_conflict',
    title: 'MonthlyPlanConflictError',
    status: 409
};
const INVALID_MONTH: Record<string, unknown> = { type: 'summary.invalid_month', title: 'InvalidSummaryMonthError', status: 422 };

@ApiTags('spending')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('spending/summary')
export class SummaryController {
    public constructor(private readonly summary: SummaryApplication) {}

    @Get()
    @ApiOperation({ summary: 'Monthly spending summary', description: SUMMARY_DESCRIPTION })
    @ApiZodQuery(summaryQuerySchema)
    @ApiZodResponse({ status: 200, description: 'Monthly summary', schema: monthlySummarySchema })
    @ApiProblemResponse({ status: 400, description: 'Invalid summary query', example: INVALID_INPUT })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED
    })
    @ApiProblemResponse({
        status: 422,
        description: 'Malformed, earlier than 2000-01 or future month (summary.invalid_month)',
        example: INVALID_MONTH
    })
    public async get(@Query() query: SummaryQueryDto): Promise<MonthlySummary> {
        return this.summary.get(query.month, query.includeSurplus === 'true');
    }

    @Put('coverage')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Confirm or undo full month coverage',
        description:
            'Changes only manual coverage. To undo, send previousConfirmed and the returned revision as expectedRevision. Replays are safe and stale changes return conflict.'
    })
    @ApiZodBody(confirmationChangeSchema)
    @ApiZodResponse({ status: 200, description: 'Current month confirmation and change outcome', schema: confirmationResultSchema })
    @ApiProblemResponse({ status: 400, description: 'Invalid coverage payload', example: INVALID_INPUT })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'Editor role required', example: FORBIDDEN })
    @ApiProblemResponse({ status: 422, description: 'Malformed, earlier than 2000-01 or future month', example: INVALID_MONTH })
    public async confirm(@Body() body: ConfirmationChangeDto): Promise<ConfirmationResult> {
        return this.summary.confirm(body);
    }

    @Put('income')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Declare, clear or undo monthly income',
        description:
            'Sets declared monthly income in BRL cents from the requested month forward without changing earlier months. ' +
            'Send amountMinor: null to clear from this month forward, or inherit: true to remove this month own entry and inherit earlier months. ' +
            'To undo, send previousAmountMinor, inherit: previousInherited and the returned revision as expectedRevision; stale changes return 409.'
    })
    @ApiZodBody(monthlyPlanChangeSchema)
    @ApiZodResponse({ status: 200, description: 'Current monthly income plan and change outcome', schema: monthlyPlanResultSchema })
    @ApiProblemResponse({ status: 400, description: 'Invalid monthly income payload', example: INVALID_INPUT })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'Editor role required', example: FORBIDDEN })
    @ApiProblemResponse({
        status: 409,
        description: 'A newer change exists for this month (summary.monthly_plan_conflict)',
        example: PLAN_CONFLICT
    })
    @ApiProblemResponse({ status: 422, description: 'Malformed, earlier than 2000-01 or future month', example: INVALID_MONTH })
    public async changeIncome(@Body() body: MonthlyPlanChangeDto): Promise<MonthlyPlanResult> {
        return this.summary.changePlan({
            month: body.month,
            amountMinor: body.amountMinor ?? null,
            inherit: body.inherit ?? false,
            expectedRevision: body.expectedRevision,
            kind: 'income'
        });
    }

    @Put('savings-goal')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Define, clear or undo monthly savings goal',
        description:
            'Sets the explicit monthly savings goal in BRL cents from the requested month forward without changing earlier months. ' +
            'Send amountMinor: null to clear from this month forward, or inherit: true to remove this month own entry and inherit earlier months. ' +
            'To undo, send previousAmountMinor, inherit: previousInherited and the returned revision as expectedRevision; stale changes return 409.'
    })
    @ApiZodBody(monthlyPlanChangeSchema)
    @ApiZodResponse({ status: 200, description: 'Current monthly savings goal and change outcome', schema: monthlyPlanResultSchema })
    @ApiProblemResponse({ status: 400, description: 'Invalid savings goal payload', example: INVALID_INPUT })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'Editor role required', example: FORBIDDEN })
    @ApiProblemResponse({
        status: 409,
        description: 'A newer change exists for this month (summary.monthly_plan_conflict)',
        example: PLAN_CONFLICT
    })
    @ApiProblemResponse({ status: 422, description: 'Malformed, earlier than 2000-01 or future month', example: INVALID_MONTH })
    public async changeSavingsGoal(@Body() body: MonthlyPlanChangeDto): Promise<MonthlyPlanResult> {
        return this.summary.changePlan({
            month: body.month,
            amountMinor: body.amountMinor ?? null,
            inherit: body.inherit ?? false,
            expectedRevision: body.expectedRevision,
            kind: 'savings_goal'
        });
    }
}

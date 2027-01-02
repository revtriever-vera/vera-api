import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse, ProblemDoc } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { InvestmentBalancesApplication } from '../../application/investment-balances.application';
import {
    AddBalanceDto,
    addBalanceSchema,
    BalanceParamsDto,
    BalanceRemoval,
    balanceRemovalSchema,
    balancesSchema,
    BalanceUndoResult,
    balanceUndoResultSchema,
    BalanceWrite,
    balanceWriteSchema,
    CorrectBalanceDto,
    correctBalanceSchema,
    GroupTotalWrite,
    groupTotalWriteSchema,
    InvestmentBalance,
    SetGroupTotalDto,
    setGroupTotalSchema,
    UndoBalanceDto,
    undoBalanceRequestSchema
} from '../../validation/investment-balances.schemas';

const BALANCE_ID: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Investment balance id' };
const INVALID: ProblemDoc = {
    status: 400,
    description: 'Invalid payload or identifier',
    example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
};
const UNAUTHORIZED: ProblemDoc = {
    status: 401,
    description: 'Missing or invalid session',
    example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
};
const FORBIDDEN: ProblemDoc = {
    status: 403,
    description: 'An editor or owner is required',
    example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
};
const NOT_FOUND: ProblemDoc = {
    status: 404,
    description: 'Balance not found in this account',
    example: { type: 'investment_balances.not_found', title: 'InvestmentBalanceNotFoundError', status: 404 }
};
const TARGET_NOT_FOUND: ProblemDoc = {
    status: 404,
    description: 'Replaced position or fixed income title not found in this account',
    example: {
        type: 'investment_balances.target_not_found',
        title: 'InvestmentBalanceTargetNotFoundError',
        status: 404,
        meta: { kind: 'position', id: '0199c3a0-0000-7000-8000-000000000001' }
    }
};
const DATE_IN_FUTURE: ProblemDoc = {
    status: 422,
    description: 'Balance date is after today in the company time zone',
    example: {
        type: 'investment_balances.date_in_future',
        title: 'InvestmentBalanceDateInFutureError',
        status: 422,
        meta: { valueDate: '2027-01-03' }
    }
};
const ADD_UNPROCESSABLE: ProblemDoc = {
    status: 422,
    description:
        'Balance date after today (investment_balances.date_in_future), group mismatch with replaced holding ' +
        '(investment_balances.target_group_mismatch), or an active group total prevents overriding a single holding ' +
        '(investment_balances.group_total_active)',
    example: {
        type: 'investment_balances.date_in_future',
        title: 'InvestmentBalanceDateInFutureError',
        status: 422,
        meta: { valueDate: '2027-01-03' }
    }
};
const CORRECT_UNPROCESSABLE: ProblemDoc = {
    status: 422,
    description:
        'Balance date after today (investment_balances.date_in_future), or an active group total prevents correcting a holding ' +
        'replacement in that group (investment_balances.group_total_active)',
    example: {
        type: 'investment_balances.group_total_active',
        title: 'InvestmentBalanceGroupTotalActiveError',
        status: 422,
        meta: { group: 'stocks' }
    }
};

@ApiTags('investment-balances')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('investment-balances')
export class InvestmentBalancesController {
    public constructor(private readonly balances: InvestmentBalancesApplication) {}

    @Get()
    @RequiresRole('viewer')
    @Header('Cache-Control', 'no-store')
    @ApiOperation({
        summary: 'List investment balances',
        description: 'Returns the active balances in BRL, independently of portfolio positions and returns.'
    })
    @ApiZodResponse({ status: 200, description: 'Investment balances of the account', schema: balancesSchema })
    @ApiProblemResponse(UNAUTHORIZED)
    public async list(): Promise<InvestmentBalance[]> {
        return this.balances.list();
    }

    @Post()
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Add an investment balance or override a position/title value',
        description:
            'Records one manual balance alongside existing balances, or replaces one position or fixed income title in the unified ' +
            'portfolio when `replaces` is informed. Use PUT /investment-balances/total for a group total.'
    })
    @ApiZodBody(addBalanceSchema)
    @ApiZodResponse({ status: 201, description: 'New or updated balance and undo identifiers', schema: balanceWriteSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    @ApiProblemResponse(TARGET_NOT_FOUND)
    @ApiProblemResponse(ADD_UNPROCESSABLE)
    public async add(@Body() input: AddBalanceDto): Promise<BalanceWrite> {
        return this.balances.add(input);
    }

    @Put('total')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Set the total of one investment group',
        description:
            'Atomically replaces all balances in the group, including contributions, with the informed total and lists all items ' +
            '(positions, fixed income titles and previous balances) in that group superseded in the unified sum.'
    })
    @ApiZodBody(setGroupTotalSchema)
    @ApiZodResponse({
        status: 200,
        description: 'Replacement balance, undo identifiers and items superseded in the group',
        schema: groupTotalWriteSchema
    })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    @ApiProblemResponse(DATE_IN_FUTURE)
    public async setGroupTotal(@Body() input: SetGroupTotalDto): Promise<GroupTotalWrite> {
        return this.balances.setGroupTotal(input);
    }

    @Patch(':id')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Correct an investment balance',
        description:
            'Updates its amount and date, retaining its source, group and any omitted details. ' +
            'Clears uncertain unless uncertain: true is sent.'
    })
    @ApiParam(BALANCE_ID)
    @ApiZodBody(correctBalanceSchema)
    @ApiZodResponse({ status: 200, description: 'Corrected balance and undo identifiers', schema: balanceWriteSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    @ApiProblemResponse(NOT_FOUND)
    @ApiProblemResponse(CORRECT_UNPROCESSABLE)
    public async correct(@Param() params: BalanceParamsDto, @Body() input: CorrectBalanceDto): Promise<BalanceWrite> {
        return this.balances.correct(params.id, input);
    }

    @Delete(':id')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Remove an investment balance',
        description: 'Removes only the selected balance and returns the identifiers needed to restore it.'
    })
    @ApiParam(BALANCE_ID)
    @ApiZodResponse({ status: 200, description: 'Undo identifiers', schema: balanceRemovalSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    @ApiProblemResponse(NOT_FOUND)
    public async remove(@Param() params: BalanceParamsDto): Promise<BalanceRemoval> {
        return this.balances.remove(params.id);
    }

    @Post('undo')
    @HttpCode(HttpStatus.OK)
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Undo the last investment balance change',
        description:
            'Accepts the undo object of the last single or batch write for this account. Retries are safe. Superseded changes return ' +
            'skipped ids.'
    })
    @ApiZodBody(undoBalanceRequestSchema)
    @ApiZodResponse({ status: 200, description: 'Balances reverted and balances left untouched', schema: balanceUndoResultSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    public async undo(@Body() input: UndoBalanceDto): Promise<BalanceUndoResult> {
        return this.balances.undo(input);
    }
}

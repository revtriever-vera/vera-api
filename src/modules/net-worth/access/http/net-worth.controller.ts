import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { holderFilterOf } from '../../../../shared/holder/holder-filter';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { NetWorthApplication } from '../../application/net-worth.application';
import {
    AddNetWorthValueDto,
    addNetWorthValueSchema,
    CreateNetWorthItemDto,
    createNetWorthItemSchema,
    NetWorthHistory,
    NetWorthHistoryQueryDto,
    netWorthHistoryQuerySchema,
    netWorthHistorySchema,
    NetWorthItemDetail,
    netWorthItemDetailSchema,
    NetWorthItemIdParamsDto,
    NetWorthOverview,
    netWorthOverviewSchema,
    NetWorthQueryDto,
    netWorthQuerySchema,
    UpdateNetWorthItemDto,
    updateNetWorthItemSchema
} from '../../validation/net-worth.schemas';

const NO_STORE: string = 'no-store';
const UNAUTHORIZED: string = 'Missing or invalid access token (identity.unauthorized)';
const FORBIDDEN: string = 'The role of the person is below editor (members.forbidden_role)';
const INVALID: string = 'Invalid payload (zod validation details in meta.errors)';
const NOT_FOUND: string = 'The item does not exist in this company (net_worth.item_not_found)';
const INVALID_VALUE: string =
    'The value is zero or negative (net_worth.value_not_positive) or the date is after today (net_worth.date_in_future, meta.field)';
const NOT_ALLOWED: string =
    'installment fields on an asset, or `recurringSeriesId` on `card_installments` (net_worth.installments_not_allowed, meta.field)';
const ITEM_ID_PARAM: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Net worth item id' };

const UNAUTHORIZED_EXAMPLE: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const FORBIDDEN_EXAMPLE: Record<string, unknown> = { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 };
const INVALID_EXAMPLE: Record<string, unknown> = { type: 'validation_failed', title: 'ZodValidationException', status: 400 };
const NOT_FOUND_EXAMPLE: Record<string, unknown> = { type: 'net_worth.item_not_found', title: 'NetWorthItemNotFoundError', status: 404 };
const INVALID_VALUE_EXAMPLE: Record<string, unknown> = {
    type: 'net_worth.value_not_positive',
    title: 'NetWorthValueNotPositiveError',
    status: 422
};

@ApiTags('net-worth')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('net-worth')
export class NetWorthController {
    public constructor(private readonly netWorth: NetWorthApplication) {}

    @Get()
    @RequiresRole('viewer')
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Read the net worth: investments plus informed assets minus informed debts',
        description:
            'Sums the portfolio total (the same `totalMinor` of `GET /portfolio/overview` with the same holder, 0 when the investments ' +
            'module is off) with the value that counts today of each informed item: the last value informed up to today, none from ' +
            '`endedOn` on. Items are informed in BRL and converted to the base currency by the same dollar rate the portfolio uses. ' +
            'Lists every item of the holder filter, ended ones included, with its last value, date and whether it is stale. ' +
            'A debt linked to a recurring series ("Assinaturas e contas") counts by its estimate: the last informed balance times the ' +
            'installments left now over the installments left then, counting the regular charges of the series after the date of the ' +
            'balance, while that balance is at most 365 days old (`estimated`, `estimatedMinor`, `paidInstallmentsSince`). A debt with ' +
            '`installmentMinor` and no link gets up to 3 `suggestedSeries` when the spending module is on.'
    })
    @ApiZodQuery(netWorthQuerySchema)
    @ApiZodResponse({ status: 200, description: 'Net worth and items', schema: netWorthOverviewSchema })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    public async overview(@Query() query: NetWorthQueryDto): Promise<NetWorthOverview> {
        return this.netWorth.overview(holderFilterOf(query.holder));
    }

    @Get('history')
    @RequiresRole('viewer')
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Read the monthly evolution of the net worth',
        description:
            'One point per month (the opening, day 1) plus today. Investments of a month are the monthly total of ' +
            '`GET /portfolio/evolution`; a month without a portfolio snapshot, or with a snapshot in another currency, is a gap ' +
            '(`investmentsMinor` and `netMinor` null), never zero. Items count on day 1 of each month by the same rule of ' +
            '`GET /net-worth`, converted by the dollar rate up to that day when the base currency is USD. Each point lists the items that ' +
            'started (`added`) or stopped (`ended`) counting since the previous one. A linked debt counts by the same estimate of ' +
            '`GET /net-worth`, with the charges up to day 1 of the month, only while its balance is at most 365 days old today; older ' +
            'points use the informed values. `current` is today, with the same numbers of ' +
            '`GET /net-worth` for the whole account. The series is of the whole account: there is no holder filter. Computed on read.'
    })
    @ApiZodQuery(netWorthHistoryQuerySchema)
    @ApiZodResponse({ status: 200, description: 'Monthly net worth and today', schema: netWorthHistorySchema })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 422,
        description: '`months` is out of 1 to 36 (net_worth.history_months_out_of_range, meta.min and meta.max)',
        example: {
            type: 'net_worth.history_months_out_of_range',
            title: 'NetWorthHistoryMonthsOutOfRangeError',
            status: 422,
            meta: { months: 37, min: 1, max: 36 }
        }
    })
    public async history(@Query() query: NetWorthHistoryQueryDto): Promise<NetWorthHistory> {
        return this.netWorth.history(query.months);
    }

    @Post('items')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({
        summary: 'Inform an asset or a debt',
        description:
            'Creates an item from its type and a value; the date defaults to today in the company time zone and the name is optional. ' +
            'The value is always positive, also for a debt: the side comes from the type. The company holds at most 50 active items. ' +
            'A debt also takes `installmentMinor` and `installmentsLeft`.'
    })
    @ApiZodBody(createNetWorthItemSchema)
    @ApiZodResponse({ status: 201, description: 'Item created with its first value', schema: netWorthItemDetailSchema })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({ status: 403, description: FORBIDDEN, example: FORBIDDEN_EXAMPLE })
    @ApiProblemResponse({
        status: 422,
        description: `${INVALID_VALUE}, the limit of active items was reached (net_worth.limit_reached, meta.limit), the holder is not a person of the account (members.invalid_holder) or ${NOT_ALLOWED}`,
        example: { type: 'net_worth.limit_reached', title: 'NetWorthLimitReachedError', status: 422, meta: { limit: 50 } }
    })
    public async create(@Body() body: CreateNetWorthItemDto): Promise<NetWorthItemDetail> {
        return this.netWorth.create(body);
    }

    @Get('items/:id')
    @RequiresRole('viewer')
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({ summary: 'Read an item with its history', description: 'Returns the item and every informed value, oldest first.' })
    @ApiParam(ITEM_ID_PARAM)
    @ApiZodResponse({ status: 200, description: 'Item and history', schema: netWorthItemDetailSchema })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({ status: 404, description: NOT_FOUND, example: NOT_FOUND_EXAMPLE })
    public async get(@Param() params: NetWorthItemIdParamsDto): Promise<NetWorthItemDetail> {
        return this.netWorth.get(params.id);
    }

    @Post('items/:id/values')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({
        summary: 'Inform a new value of an item',
        description:
            'Adds a dated value to the history ("Atualizar", "Confirmar saldo"); the date defaults to today. Informing a date that ' +
            'already has a value replaces the value of that day. A debt also takes `installmentsLeft`; the count of paid installments ' +
            'restarts from the new value, so the estimate goes away until the next charge.'
    })
    @ApiParam(ITEM_ID_PARAM)
    @ApiZodBody(addNetWorthValueSchema)
    @ApiZodResponse({ status: 201, description: 'Item with the updated history', schema: netWorthItemDetailSchema })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({ status: 403, description: FORBIDDEN, example: FORBIDDEN_EXAMPLE })
    @ApiProblemResponse({ status: 404, description: NOT_FOUND, example: NOT_FOUND_EXAMPLE })
    @ApiProblemResponse({ status: 422, description: `${INVALID_VALUE} or ${NOT_ALLOWED}`, example: INVALID_VALUE_EXAMPLE })
    public async addValue(@Param() params: NetWorthItemIdParamsDto, @Body() body: AddNetWorthValueDto): Promise<NetWorthItemDetail> {
        return this.netWorth.addValue(params.id, body);
    }

    @Patch('items/:id')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Edit an item',
        description:
            'Changes the name, the holder and `endedOn` ("Não tenho mais"). An ended item stops counting from that date on and keeps ' +
            'its history; `endedOn: null` reopens it, within the limit of 50 active items. A debt also takes `installmentMinor` and ' +
            '`recurringSeriesId` (the series that pays it); linking a suggested series confirms it in "Assinaturas e contas".'
    })
    @ApiParam(ITEM_ID_PARAM)
    @ApiZodBody(updateNetWorthItemSchema)
    @ApiZodResponse({ status: 200, description: 'Item after the change', schema: netWorthItemDetailSchema })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({ status: 403, description: FORBIDDEN, example: FORBIDDEN_EXAMPLE })
    @ApiProblemResponse({ status: 404, description: NOT_FOUND, example: NOT_FOUND_EXAMPLE })
    @ApiProblemResponse({
        status: 422,
        description:
            '`endedOn` is after today (net_worth.date_in_future), reopening passes the limit (net_worth.limit_reached), the holder ' +
            `is not a person of the account (members.invalid_holder), ${NOT_ALLOWED}, or the series does not exist in this company, ` +
            'was dismissed or stopped, or already pays another debt (net_worth.series_not_linkable, meta.reason: `not_found`, ' +
            '`dismissed`, `stopped`, `already_linked`)',
        example: { type: 'net_worth.date_in_future', title: 'NetWorthDateInFutureError', status: 422, meta: { field: 'endedOn' } }
    })
    public async update(@Param() params: NetWorthItemIdParamsDto, @Body() body: UpdateNetWorthItemDto): Promise<NetWorthItemDetail> {
        return this.netWorth.update(params.id, body);
    }

    @Delete('items/:id')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Remove an item',
        description: 'Removes the item and its whole history (a wrong entry). To keep the history, end it with `endedOn` instead.'
    })
    @ApiParam(ITEM_ID_PARAM)
    @ApiNoContentResponse({ description: 'Item removed' })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({ status: 403, description: FORBIDDEN, example: FORBIDDEN_EXAMPLE })
    @ApiProblemResponse({ status: 404, description: NOT_FOUND, example: NOT_FOUND_EXAMPLE })
    public async remove(@Param() params: NetWorthItemIdParamsDto): Promise<void> {
        await this.netWorth.remove(params.id);
    }
}

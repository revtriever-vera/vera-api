import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { TransactionListApplication, TransactionListView, UncategorizedGroupsView } from '../../application/transaction-list.application';
import { GroupCategorizedView, RecategorizedView, TransactionWriteApplication } from '../../application/transaction-write.application';
import type { TransactionView } from '../../domain/transactions.types';
import { CreateManualExpenseDto, createManualExpenseSchema } from '../../validation/manual-expense.schemas';
import {
    CategorizeGroupDto,
    categorizeGroupSchema,
    groupCategorizedSchema,
    ListQueryDto,
    listQueryBaseSchema,
    RecategorizeDto,
    recategorizeSchema,
    recategorizedSchema,
    TransactionIdParamsDto,
    transactionListSchema,
    UncategorizedCountQueryDto,
    uncategorizedCountQuerySchema,
    uncategorizedCountSchema,
    UncategorizedGroupsQueryDto,
    uncategorizedGroupsQuerySchema,
    uncategorizedGroupsSchema,
    transactionViewSchema
} from '../../validation/transactions.schemas';

const UNAUTHORIZED: string = 'Missing or invalid access token (identity.unauthorized)';
const INVALID: string = 'Invalid query or payload (zod validation details in meta.errors)';
const TRANSACTION_ID_PARAM: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Transaction id' };

const UNAUTHORIZED_EXAMPLE: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const INVALID_EXAMPLE: Record<string, unknown> = { type: 'validation_failed', title: 'ZodValidationException', status: 400 };
const NOT_FOUND_EXAMPLE: Record<string, unknown> = {
    type: 'transactions.transaction_not_found',
    title: 'TransactionNotFoundError',
    status: 404
};

const TRANSACTION_EXAMPLE: Record<string, unknown> = {
    id: '0199c3a0-7b1e-7c52-9d0e-3f6a1b2c4d5e',
    accountId: '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e',
    accountName: 'Nubank Cartão',
    date: '2026-09-22',
    amountMinor: -229560,
    currency: 'BRL',
    description: 'RESTAURANTE COCO BAMBU',
    counterpartyName: null,
    categoryId: '0199c3a0-1111-7c52-9d0e-3f6a1b2c4d5e',
    categorySource: 'provider',
    ruleId: null,
    source: 'pluggy',
    installment: null,
    isSample: false
};

@ApiTags('spending')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('spending/transactions')
export class TransactionsController {
    public constructor(
        private readonly list: TransactionListApplication,
        private readonly writes: TransactionWriteApplication
    ) {}

    @Get()
    @ApiOperation({
        summary: 'List the transactions of the company',
        description:
            'Newest first (date, then id). Without `month`, `from` and `to` it lists the current month in the time zone of the company. ' +
            '`totals` cover the whole query, not only the page.'
    })
    @ApiZodQuery(listQueryBaseSchema)
    @ApiZodResponse({
        status: 200,
        description: 'Page of transactions with the totals of the query',
        schema: transactionListSchema,
        example: {
            data: [TRANSACTION_EXAMPLE],
            pagination: { page: 1, pageSize: 50, totalRecords: 1, totalPages: 1 },
            totals: { inMinor: 0, outMinor: -229560, count: 1 }
        }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    public async listTransactions(@Query() query: ListQueryDto): Promise<TransactionListView> {
        return this.list.list(query);
    }

    @Post()
    @RequiresRole('editor')
    @HttpCode(HttpStatus.CREATED)
    @ApiOperation({
        summary: 'Record an expense by hand',
        description:
            'Records one expense in the Cash account of the company (created on first use), with `source = manual`, through the same ' +
            'path as an expense told to the assistant. Without `categoryId` the rules and the dictionary categorize it; with it the ' +
            'category is final. The month totals, the summary and the recurring detection count it at once. ' +
            'Undo with `DELETE /spending/transactions/{id}`.'
    })
    @ApiZodBody(createManualExpenseSchema)
    @ApiZodResponse({
        status: 201,
        description: 'The transaction recorded',
        schema: transactionViewSchema,
        example: {
            ...TRANSACTION_EXAMPLE,
            accountName: 'Dinheiro',
            amountMinor: -4500,
            description: 'Ifood',
            categorySource: 'user',
            source: 'manual',
            isRecurring: false
        }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 403,
        description: 'The role of the user cannot write (members.forbidden_role)',
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The category does not exist in this company (categories.category_not_found)',
        example: { type: 'categories.category_not_found', title: 'CategoryNotFoundError', status: 404 }
    })
    @ApiProblemResponse({
        status: 409,
        description: 'The spending module is turned off for the company (transactions.spending_off)',
        example: { type: 'transactions.spending_off', title: 'SpendingOffError', status: 409 }
    })
    @ApiProblemResponse({
        status: 422,
        description:
            'Amount not positive or above R$ 1.000.000,00, or a date that does not exist, is in the future or is older than 90 days ' +
            '(transactions.invalid_manual_expense, `meta.reason`); an income category (transactions.category_kind_mismatch); or the ' +
            'transactions limit (transactions.limit_reached)',
        example: {
            type: 'transactions.invalid_manual_expense',
            title: 'InvalidManualExpenseError',
            status: 422,
            meta: { reason: 'future' }
        }
    })
    public async createManual(@Body() body: CreateManualExpenseDto): Promise<TransactionView> {
        return this.writes.createManual(body);
    }

    @Get('uncategorized-count')
    @ApiOperation({
        summary: 'Count the outgoing transactions without category',
        description: 'Counts all time, or only `month` when sent; example data excluded. Without `month` it feeds the counter of the menu.'
    })
    @ApiZodQuery(uncategorizedCountQuerySchema)
    @ApiZodResponse({
        status: 200,
        description: 'Number of uncategorized outgoing transactions',
        schema: uncategorizedCountSchema,
        example: { count: 2 }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    public async uncategorizedCount(@Query() query: UncategorizedCountQueryDto): Promise<{ count: number }> {
        return this.list.uncategorizedCount(query);
    }

    @Get('uncategorized-groups')
    @ApiOperation({
        summary: 'Group the transactions without category by payee or description',
        description:
            'Groups by the key a rule would use: the payee when the transaction has one, otherwise the normalized description; ' +
            'one group per currency. Largest group first. Example data excluded. Without `month`, all time. With the default ' +
            'direction `out`, `count` equals `uncategorized-count` for the same month.'
    })
    @ApiZodQuery(uncategorizedGroupsQuerySchema)
    @ApiZodResponse({
        status: 200,
        description: 'Groups of uncategorized transactions',
        schema: uncategorizedGroupsSchema,
        example: {
            month: '2026-09',
            direction: 'out',
            count: 12,
            groups: [
                {
                    scope: 'description',
                    key: 'UBER TRIP',
                    label: 'UBER* TRIP',
                    direction: 'out',
                    currency: 'BRL',
                    count: 12,
                    totalMinor: -24830,
                    examples: [{ ...TRANSACTION_EXAMPLE, description: 'UBER* TRIP', categoryId: null, categorySource: 'none' }]
                }
            ]
        }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    public async uncategorizedGroups(@Query() query: UncategorizedGroupsQueryDto): Promise<UncategorizedGroupsView> {
        return this.list.uncategorizedGroups(query);
    }

    @Post('uncategorized-groups/categorize')
    @HttpCode(200)
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Categorize a group of transactions without category',
        description:
            'Creates or updates the rule "always to this category" for the key of the group and applies it to the past, all in one ' +
            'database transaction, through the same path as a correction with `rule`. A transaction the user corrected by hand keeps ' +
            'its category. `recategorized` counts every transaction that changed, the group included.'
    })
    @ApiZodBody(categorizeGroupSchema)
    @ApiZodResponse({
        status: 200,
        description: 'Rule saved and transactions recategorized',
        schema: groupCategorizedSchema,
        example: {
            rule: {
                id: '0199c3a0-3333-7c52-9d0e-3f6a1b2c4d5e',
                matchType: 'description',
                label: 'UBER TRIP',
                appliesTo: 'out',
                categoryId: '0199c3a0-1111-7c52-9d0e-3f6a1b2c4d5e',
                createdAt: '2026-10-12T10:00:00.000Z',
                updatedAt: '2026-10-12T10:00:00.000Z'
            },
            recategorized: 12
        }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 404,
        description: 'The category does not exist in this company (categories.category_not_found)',
        example: { type: 'categories.category_not_found', title: 'CategoryNotFoundError', status: 404 }
    })
    @ApiProblemResponse({
        status: 422,
        description:
            'Empty key or no uncategorized transaction in the group (categories.invalid_rule), income category on an outgoing ' +
            'group (transactions.category_kind_mismatch) or the 500 rules limit (categories.limit_reached)',
        example: { type: 'categories.invalid_rule', title: 'InvalidCorrectionRuleError', status: 422, meta: { reason: 'group_empty' } }
    })
    public async categorizeGroup(@Body() body: CategorizeGroupDto): Promise<GroupCategorizedView> {
        return this.writes.categorizeGroup(body);
    }

    @Patch(':id')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Recategorize a transaction',
        description:
            'A category chosen here is final: no sync and no rule overwrites it. `categoryId: null` goes back to the automatic ' +
            'categorization. With `rule` it also creates or updates the rule "always to this category" and applies it to the past, ' +
            'all in one database transaction; `recategorized` counts the other transactions that changed.'
    })
    @ApiParam(TRANSACTION_ID_PARAM)
    @ApiZodBody(recategorizeSchema)
    @ApiZodResponse({
        status: 200,
        description: 'Transaction updated',
        schema: recategorizedSchema,
        example: {
            transaction: { ...TRANSACTION_EXAMPLE, categorySource: 'user' },
            rule: {
                id: '0199c3a0-3333-7c52-9d0e-3f6a1b2c4d5e',
                matchType: 'counterparty',
                label: 'Maria Souza',
                appliesTo: 'out',
                categoryId: '0199c3a0-1111-7c52-9d0e-3f6a1b2c4d5e',
                createdAt: '2026-10-12T10:00:00.000Z',
                updatedAt: '2026-10-12T10:00:00.000Z'
            },
            recategorized: 1
        }
    })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 404,
        description:
            'The transaction or the category does not exist in this company (transactions.transaction_not_found, categories.category_not_found)',
        example: NOT_FOUND_EXAMPLE
    })
    @ApiProblemResponse({
        status: 422,
        description:
            'Income category on an outgoing transaction (transactions.category_kind_mismatch) or a rule that cannot be created ' +
            'from this transaction (categories.invalid_rule), including the 500 rules limit (categories.limit_reached)',
        example: { type: 'transactions.category_kind_mismatch', title: 'CategoryKindMismatchError', status: 422 }
    })
    public async recategorize(@Param() params: TransactionIdParamsDto, @Body() body: RecategorizeDto): Promise<RecategorizedView> {
        return this.writes.recategorize(params.id, body);
    }

    @Delete(':id')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Delete a transaction recorded by hand',
        description:
            'Soft deletes one transaction with `source = manual` (an expense recorded through the conversation). The month totals and ' +
            'the summary stop counting it, and the recurring detection runs again as after an ingestion. Transactions from a bank ' +
            'connection, a statement or the example data cannot be deleted one by one.'
    })
    @ApiParam(TRANSACTION_ID_PARAM)
    @ApiNoContentResponse({ description: 'Transaction deleted' })
    @ApiProblemResponse({ status: 400, description: INVALID, example: INVALID_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: UNAUTHORIZED, example: UNAUTHORIZED_EXAMPLE })
    @ApiProblemResponse({
        status: 403,
        description: 'The role of the user cannot write (members.forbidden_role)',
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The transaction does not exist in this company or was already deleted (transactions.transaction_not_found)',
        example: NOT_FOUND_EXAMPLE
    })
    @ApiProblemResponse({
        status: 409,
        description: 'The transaction was not recorded by hand (transactions.transaction_not_manual)',
        example: { type: 'transactions.transaction_not_manual', title: 'TransactionNotManualError', status: 409 }
    })
    public async remove(@Param() params: TransactionIdParamsDto): Promise<void> {
        await this.writes.removeManual(params.id);
    }
}

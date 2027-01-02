import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { TransactionListApplication, TransactionListView, UncategorizedGroupsView } from '../../application/transaction-list.application';
import {
    GroupCategorizedView,
    RecategorizedView,
    RevertedRecategorizeView,
    TransactionWriteApplication
} from '../../application/transaction-write.application';
import {
    CategorizeGroupDto,
    categorizeGroupSchema,
    groupCategorizedSchema,
    ListQueryDto,
    listQueryBaseSchema,
    RecategorizeDto,
    recategorizeSchema,
    recategorizedSchema,
    RevertRecategorizeDto,
    revertedRecategorizeSchema,
    revertRecategorizeSchema,
    TransactionIdParamsDto,
    transactionListSchema,
    UncategorizedCountQueryDto,
    uncategorizedCountQuerySchema,
    uncategorizedCountSchema,
    UncategorizedGroupsQueryDto,
    uncategorizedGroupsQuerySchema,
    uncategorizedGroupsSchema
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
const REVERT_CONFLICT_EXAMPLE: Record<string, unknown> = {
    type: 'transactions.category_revert_conflict',
    title: 'CategoryRevertConflictError',
    status: 409,
    meta: { transactionId: '0199c3a0-7b1e-7c52-9d0e-3f6a1b2c4d5e', reason: 'rule_changed' }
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
    source: 'bank_connection',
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
            'categorization. With `rule` it also creates or updates the rule "always to this category"; with `rule.applyToPast` ' +
            '(default true) it recategorizes the past in the same database transaction (`recategorized` counts the other transactions ' +
            'that changed). Set `rule.applyToPast: false` to keep past transactions untouched and apply the rule only to future ' +
            'transactions. Returns `correctionId` to undo this change via `POST /spending/transactions/{id}/revert`.'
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
            recategorized: 1,
            correctionId: '0199c3a0-4444-7c52-9d0e-3f6a1b2c4d5e'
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

    @Post(':id/revert')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Revert a category correction on a transaction',
        description:
            'Restores the transaction to its category and origin from before the correction identified by `correctionId`, and removes ' +
            'the rule it created or restores the rule it updated. Refuses with 409 `transactions.category_revert_conflict` when the ' +
            'transaction or rule changed afterwards, so newer edits are never overwritten.'
    })
    @ApiParam(TRANSACTION_ID_PARAM)
    @ApiZodBody(revertRecategorizeSchema)
    @ApiZodResponse({
        status: 200,
        description: 'Transaction and rule restored',
        schema: revertedRecategorizeSchema,
        example: {
            transaction: TRANSACTION_EXAMPLE,
            rule: null,
            ruleAction: 'removed'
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
        description: 'The transaction does not exist in this company (transactions.transaction_not_found)',
        example: NOT_FOUND_EXAMPLE
    })
    @ApiProblemResponse({
        status: 409,
        description:
            'The transaction or its rule changed after the correction, or the correction was already reverted (transactions.category_revert_conflict)',
        example: REVERT_CONFLICT_EXAMPLE
    })
    public async revertRecategorize(
        @Param() params: TransactionIdParamsDto,
        @Body() body: RevertRecategorizeDto
    ): Promise<RevertedRecategorizeView> {
        return this.writes.revertRecategorize(params.id, body);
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

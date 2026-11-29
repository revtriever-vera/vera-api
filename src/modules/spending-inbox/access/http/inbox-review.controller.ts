import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { InboxItemsApplication } from '../../application/inbox-items.application';
import {
    ConfirmBodyDto,
    confirmBodySchema,
    ConfirmResult,
    confirmResultSchema,
    inboxItemSchema,
    InboxItemView,
    InboxSenderList,
    inboxSenderListSchema,
    ItemIdParamDto,
    PendingCount,
    pendingCountSchema,
    SenderIdParamDto
} from '../../validation/spending-inbox.schemas';

const ITEM_ID: string = '0199c3a0-7777-7c52-9d0e-3f6a1b2c4d5e';

const CONFIRMED_ITEM: InboxItemView = {
    id: ITEM_ID,
    from: 'faturas@banco-exemplo.com.br',
    subject: 'Seu extrato chegou',
    sentAt: '2026-11-28T11:58:00.000Z',
    receivedAt: '2026-11-28T12:00:00.000Z',
    senderStatus: 'known',
    status: 'confirmed',
    statusReason: null,
    forwardingCode: null,
    confirmedAt: '2026-11-28T12:05:00.000Z',
    expiresAt: '2026-12-05T12:00:00.000Z',
    attachments: [],
    attachmentsDiscarded: 0
};

const CONFIRM_EXAMPLE: ConfirmResult = {
    item: CONFIRMED_ITEM,
    imports: [
        {
            importId: '0199c3a0-5555-7c52-9d0e-3f6a1b2c4d5e',
            accountId: '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e',
            accountName: 'Nubank Cartão',
            inserted: 42,
            duplicates: 0,
            uncategorized: 5,
            periodStart: '2026-10-28',
            periodEnd: '2026-11-27'
        }
    ]
};

const NEW_SENDER_ACCEPTED: InboxItemView = { ...CONFIRMED_ITEM, status: 'received', confirmedAt: null };

const SENDERS_EXAMPLE: InboxSenderList = {
    senders: [{ id: '0199c3a0-9999-7c52-9d0e-3f6a1b2c4d5e', email: 'faturas@banco-exemplo.com.br', acceptedAt: '2026-11-28T12:01:00.000Z' }]
};

const UNAUTHORIZED: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const FORBIDDEN: Record<string, unknown> = { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 };
const NOT_FOUND: Record<string, unknown> = { type: 'inbox.item_not_found', title: 'InboxItemNotFoundError', status: 404 };

const ITEM_ID_PARAM: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Inbox item id' };
const SENDER_ID_PARAM: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Accepted sender id' };

@ApiTags('spending')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('spending/inbox')
export class InboxReviewController {
    public constructor(private readonly items: InboxItemsApplication) {}

    @Get('items/pending-count')
    @RequiresRole('viewer')
    @ApiOperation({
        summary: 'How many items wait for the person',
        description:
            'Counts the open items that are ready to check, from a new sender or a Gmail forwarding confirmation, for the menu badge.'
    })
    @ApiZodResponse({ status: 200, description: 'The count', schema: pendingCountSchema, example: { count: 3 } })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    public async pendingCount(): Promise<PendingCount> {
        return this.items.pendingCount();
    }

    @Post('items/:id/confirm')
    @ApiParam(ITEM_ID_PARAM)
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Save a ready item as transactions',
        description:
            'The "save to spending" tap: each attachment that was read becomes a statement import of the channel email, through the ' +
            'same service as the file upload, categorized by the rules; an OFX or CSV keeps its format and a PDF or image read by the ' +
            'model is saved with the format model. Send the suggested account, another account or the name of a new one; when the ' +
            'item has several attachments, all go to that account. The sealed attachments are deleted afterwards. Each import is ' +
            'undone with DELETE /spending/imports/:id. Saving twice writes nothing the second time.'
    })
    @ApiZodBody(confirmBodySchema)
    @ApiZodResponse({
        status: 200,
        description: 'The confirmed item and its imports',
        schema: confirmResultSchema,
        example: CONFIRM_EXAMPLE
    })
    @ApiProblemResponse({ status: 400, description: 'Invalid body or id (zod validation details in meta.errors)' })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'The Viewer role cannot save an item', example: FORBIDDEN })
    @ApiProblemResponse({
        status: 404,
        description: 'No open item with this id (inbox.item_not_found), or the account does not exist',
        example: NOT_FOUND
    })
    @ApiProblemResponse({
        status: 409,
        description:
            'The item was already saved (inbox.item_already_confirmed) or is not ready to check (inbox.item_not_ready, with meta.status)',
        example: { type: 'inbox.item_already_confirmed', title: 'InboxItemAlreadyConfirmedError', status: 409 }
    })
    @ApiProblemResponse({
        status: 422,
        description: 'The currency of the statement differs from the one of the chosen account (imports.currency_mismatch)',
        example: { type: 'imports.currency_mismatch', title: 'CurrencyMismatchError', status: 422 }
    })
    public async confirm(@Param() params: ItemIdParamDto, @Body() body: ConfirmBodyDto): Promise<ConfirmResult> {
        return this.items.confirm(params.id, { accountId: body.accountId ?? null, accountName: body.newAccountName ?? null });
    }

    @Delete('items/:id')
    @ApiParam(ITEM_ID_PARAM)
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Discard an item',
        description: 'Deletes the item and its sealed attachments at once. Transactions already saved from it stay.'
    })
    @ApiNoContentResponse({ description: 'Discarded' })
    @ApiProblemResponse({ status: 400, description: 'The id is not a uuid (zod validation details in meta.errors)' })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'The Viewer role cannot discard an item', example: FORBIDDEN })
    @ApiProblemResponse({ status: 404, description: 'No open item with this id (inbox.item_not_found)', example: NOT_FOUND })
    public async discard(@Param() params: ItemIdParamDto): Promise<void> {
        await this.items.discard(params.id);
    }

    @Post('items/:id/accept-sender')
    @ApiParam(ITEM_ID_PARAM)
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Accept the sender of an item from a new sender',
        description:
            'Makes the From address of the item a known sender of the account, so the next messages from it are read on arrival. ' +
            'This item and the other open ones from the same sender go back to received and are read by the queue right away, so ' +
            'the answer still shows received; list the items again to see them ready. A known sender still goes through the ' +
            'check before saving and the AI limit. Accepting an item whose sender is already known returns it as it is.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'The item after the sender was accepted',
        schema: inboxItemSchema,
        example: NEW_SENDER_ACCEPTED
    })
    @ApiProblemResponse({ status: 400, description: 'The id is not a uuid (zod validation details in meta.errors)' })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'The Viewer role cannot accept a sender', example: FORBIDDEN })
    @ApiProblemResponse({ status: 404, description: 'No open item with this id (inbox.item_not_found)', example: NOT_FOUND })
    @ApiProblemResponse({
        status: 409,
        description: 'The item is not waiting as a new sender, for example a Gmail forwarding confirmation (inbox.sender_not_acceptable)',
        example: { type: 'inbox.sender_not_acceptable', title: 'InboxSenderNotAcceptableError', status: 409 }
    })
    public async acceptSender(@Param() params: ItemIdParamDto): Promise<InboxItemView> {
        return this.items.acceptSender(params.id);
    }

    @Get('senders')
    @RequiresRole('viewer')
    @ApiOperation({
        summary: 'Accepted senders of the account',
        description: 'Lists the senders someone accepted, oldest first. The login e-mails of the members are known without being listed.'
    })
    @ApiZodResponse({ status: 200, description: 'The accepted senders', schema: inboxSenderListSchema, example: SENDERS_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    public async senders(): Promise<InboxSenderList> {
        return this.items.senderList();
    }

    @Delete('senders/:id')
    @ApiParam(SENDER_ID_PARAM)
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Remove an accepted sender',
        description: 'The next messages from it arrive as a new sender again. Items already received stay as they are.'
    })
    @ApiNoContentResponse({ description: 'Removed' })
    @ApiProblemResponse({ status: 400, description: 'The id is not a uuid (zod validation details in meta.errors)' })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'The Viewer role cannot remove a sender', example: FORBIDDEN })
    @ApiProblemResponse({
        status: 404,
        description: 'No accepted sender with this id (inbox.sender_not_found)',
        example: { type: 'inbox.sender_not_found', title: 'InboxSenderNotFoundError', status: 404 }
    })
    public async removeSender(@Param() params: SenderIdParamDto): Promise<void> {
        await this.items.removeSender(params.id);
    }
}

import { Body, Controller, Get, Header, HttpCode, HttpStatus, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { RateLimit, RateLimitSubject } from '../../../../core/throttle/rate-limit.decorator';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { InboxAddressApplication } from '../../application/inbox-address.application';
import { InboxItemsApplication } from '../../application/inbox-items.application';
import {
    AddressView,
    addressViewSchema,
    InboxItemList,
    inboxItemListSchema,
    UpdateAddressBodyDto,
    updateAddressBodySchema
} from '../../validation/spending-inbox.schemas';

const NO_STORE: string = 'no-store';
const ROTATIONS_PER_HOUR: number = 10;
const ONE_HOUR_SECONDS: number = 3600;

const ADDRESS_EXAMPLE: AddressView = {
    address: 'extrato+7k2m9q4x8d3f6h1j5n0p2r4t6v@inbox.example.com',
    enabled: true,
    createdAt: '2026-11-28T12:00:00.000Z',
    rotatedAt: null
};

const ITEMS_EXAMPLE: InboxItemList = {
    items: [
        {
            id: '0199c3a0-7777-7c52-9d0e-3f6a1b2c4d5e',
            from: 'faturas@banco-exemplo.com.br',
            subject: 'Sua fatura chegou',
            sentAt: '2026-11-28T11:58:00.000Z',
            receivedAt: '2026-11-28T12:00:00.000Z',
            senderStatus: 'new',
            status: 'received',
            expiresAt: '2026-12-05T12:00:00.000Z',
            attachments: [{ id: '0199c3a0-8888-7c52-9d0e-3f6a1b2c4d5e', fileName: 'fatura.pdf', kind: 'pdf', sizeBytes: 182044 }],
            attachmentsDiscarded: 1
        }
    ]
};

const UNAUTHORIZED: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const FORBIDDEN: Record<string, unknown> = { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 };
const UNAVAILABLE: Record<string, unknown> = { type: 'inbox.receiving_unavailable', title: 'InboxReceivingUnavailableError', status: 503 };

function companyOf(subject: RateLimitSubject): string | null {
    return subject.companyId ?? null;
}

@ApiTags('spending')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('spending/inbox')
export class InboxController {
    public constructor(
        private readonly addresses: InboxAddressApplication,
        private readonly items: InboxItemsApplication
    ) {}

    @Get('address')
    @RequiresRole('editor')
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'The e-mail address of the account',
        description:
            'Returns the address the people of the account forward statements and invoices to, creating it on the first read. The ' +
            'code inside it is random; the database keeps only what derives it, never the code. Only Owner and Editor see it.'
    })
    @ApiZodResponse({ status: 200, description: 'The address', schema: addressViewSchema, example: ADDRESS_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'The Viewer role cannot see the address', example: FORBIDDEN })
    @ApiProblemResponse({
        status: 503,
        description: 'Receiving by e-mail is not configured (inbox.receiving_unavailable)',
        example: UNAVAILABLE
    })
    public async address(): Promise<AddressView> {
        return this.addresses.view();
    }

    @Post('address/rotate')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @Header('Cache-Control', NO_STORE)
    @RateLimit({ key: 'spending-inbox-rotate', limit: ROTATIONS_PER_HOUR, windowSeconds: ONE_HOUR_SECONDS, identify: companyOf })
    @ApiOperation({
        summary: 'Replace the e-mail address of the account',
        description: 'Draws a new code. The previous address stops receiving at once: the Worker check answers unknown_address for it.'
    })
    @ApiZodResponse({ status: 200, description: 'The new address', schema: addressViewSchema, example: ADDRESS_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'The Viewer role cannot replace the address', example: FORBIDDEN })
    @ApiProblemResponse({
        status: 429,
        description: 'More than 10 replacements in an hour for the account (core.too_many_attempts)',
        example: { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 }
    })
    @ApiProblemResponse({
        status: 503,
        description: 'Receiving by e-mail is not configured (inbox.receiving_unavailable)',
        example: UNAVAILABLE
    })
    public async rotate(): Promise<AddressView> {
        return this.addresses.rotate();
    }

    @Patch('address')
    @RequiresRole('editor')
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Turn receiving by e-mail on or off',
        description: 'While off, the Worker check answers disabled and the message is refused at SMTP. The address stays the same.'
    })
    @ApiZodBody(updateAddressBodySchema)
    @ApiZodResponse({ status: 200, description: 'The address with the new state', schema: addressViewSchema, example: ADDRESS_EXAMPLE })
    @ApiProblemResponse({ status: 400, description: 'Invalid body (zod validation details in meta.errors)' })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    @ApiProblemResponse({ status: 403, description: 'The Viewer role cannot change receiving', example: FORBIDDEN })
    @ApiProblemResponse({
        status: 503,
        description: 'Receiving by e-mail is not configured (inbox.receiving_unavailable)',
        example: UNAVAILABLE
    })
    public async update(@Body() body: UpdateAddressBodyDto): Promise<AddressView> {
        return this.addresses.setEnabled(body.enabled);
    }

    @Get('items')
    @RequiresRole('viewer')
    @ApiOperation({
        summary: 'Messages received by e-mail and still open',
        description:
            'Lists the items of the account that have not expired, newest first, with the sender, its status (known or new), the ' +
            'subject and the kept attachments, without their content.'
    })
    @ApiZodResponse({ status: 200, description: 'The items', schema: inboxItemListSchema, example: ITEMS_EXAMPLE })
    @ApiProblemResponse({ status: 401, description: 'Missing or invalid access token (identity.unauthorized)', example: UNAUTHORIZED })
    public async list(): Promise<InboxItemList> {
        return this.items.list();
    }
}

import { Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { ConnectionsApplication, ConnectionsOverview } from '../../application/connections.application';
import {
    ConnectionIdParamsDto,
    connectionsOverviewSchema,
    PurgeQueryDto,
    purgeQuerySchema
} from '../../validation/bank-connections.schemas';

const NO_STORE: string = 'no-store';
const CONNECTION_ID_PARAM: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Bank connection id' };

const UNAUTHORIZED_EXAMPLE: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };

const CONNECTION_EXAMPLE: Record<string, unknown> = {
    id: '0199c3a0-3333-7c52-9d0e-3f6a1b2c4d5e',
    itemIdHint: '0000…a001',
    connectorName: 'Nubank',
    status: 'active',
    statusReason: null,
    consentExpiresAt: '2027-01-09T12:00:00.000Z',
    lastSyncAt: '2026-10-11T12:00:00.000Z',
    lastSuccessAt: '2026-10-11T12:00:00.000Z',
    syncing: false,
    accounts: [{ accountId: '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e', name: 'Nubank Cartão', kind: 'credit_card', numberLast4: '4321' }],
    lastRun: {
        trigger: 'daily',
        status: 'succeeded',
        startedAt: '2026-10-11T12:00:00.000Z',
        finishedAt: '2026-10-11T12:00:04.000Z',
        inserted: 12,
        failureCode: null
    }
};

@ApiTags('spending')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('spending/connections')
export class ConnectionsController {
    public constructor(private readonly connections: ConnectionsApplication) {}

    @Get()
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'List the bank connections of the account',
        description:
            'Reads only the database, never the bank provider. Each connection carries its status, the linked accounts and the last ' +
            'synchronization run. Keeps `credentials` with `configured: false` for compatibility with already-published clients.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'Connections overview',
        schema: connectionsOverviewSchema,
        example: {
            credentials: {
                configured: false,
                clientIdHint: null,
                status: null,
                lastVerifiedAt: null,
                updatedAt: null
            },
            connections: [CONNECTION_EXAMPLE]
        }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    public async overview(): Promise<ConnectionsOverview> {
        return this.connections.overview();
    }

    @Delete(':id')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Disconnect a bank',
        description:
            'Marks the connection as disconnected and soft deletes it. The imported accounts and transactions stay unless ' +
            '`purgeTransactions=true`, which also soft deletes the accounts of the connection and their transactions.'
    })
    @ApiParam(CONNECTION_ID_PARAM)
    @ApiZodQuery(purgeQuerySchema)
    @ApiNoContentResponse({ description: 'Connection removed' })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The connection does not exist in this company (connections.connection_not_found)',
        example: { type: 'connections.connection_not_found', title: 'ConnectionNotFoundError', status: 404 }
    })
    public async disconnect(@Param() params: ConnectionIdParamsDto, @Query() query: PurgeQueryDto): Promise<void> {
        await this.connections.disconnect(params.id, query.purgeTransactions === 'true');
    }
}

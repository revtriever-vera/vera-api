import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { RateLimit, RateLimitSubject } from '../../../../core/throttle/rate-limit.decorator';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { ConnectionCheckResult, ConnectionsApplication, ConnectionsOverview } from '../../application/connections.application';
import type { ConnectionAuthorizationResult, InstitutionsList } from '../../domain/bank-connections.types';
import {
    connectionAuthorizationResponseSchema,
    connectionCheckResponseSchema,
    ConnectionIdParamsDto,
    connectionsOverviewSchema,
    institutionsListSchema,
    PurgeQueryDto,
    purgeQuerySchema,
    StartConnectionDto,
    startConnectionSchema
} from '../../validation/bank-connections.schemas';

const NO_STORE: string = 'no-store';
const HOUR_SECONDS: number = 3600;
const START_CONNECTION_ATTEMPTS: number = 5;
const CONNECTION_ID_PARAM: ApiParamOptions = { name: 'id', format: 'uuid', description: 'Bank connection id' };

const UNAUTHORIZED_EXAMPLE: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const FORBIDDEN_EXAMPLE: Record<string, unknown> = { type: 'identity.role_forbidden', title: 'RoleForbiddenError', status: 403 };
const NOT_FOUND_EXAMPLE: Record<string, unknown> = {
    type: 'connections.connection_not_found',
    title: 'ConnectionNotFoundError',
    status: 404
};
const TOO_MANY_EXAMPLE: Record<string, unknown> = { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 };
const DISABLED_EXAMPLE: Record<string, unknown> = {
    type: 'connections.provider_disabled',
    title: 'ProviderDisabledError',
    status: 503
};
const INSTITUTION_EXAMPLE: Record<string, unknown> = {
    id: 612,
    name: 'Nubank',
    logoUrl: '/spending/institution-logos/aHR0cHM6Ly9sb2dvcy5leGFtcGxlL251YmFuay5wbmc.deadbeef',
    availability: 'online'
};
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

function perCompany(subject: RateLimitSubject): string | null {
    return subject.companyId ?? null;
}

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

    @Get('institutions')
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'List available Brazilian personal banks',
        description:
            'Returns Brazilian personal banks that connect with CPF, with id, name, proxied logo path and operational availability, ' +
            'cached in memory. Sandbox institutions only appear when enabled in the environment.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'Available institutions',
        schema: institutionsListSchema,
        example: { institutions: [INSTITUTION_EXAMPLE] }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 503,
        description:
            'Bank connections are disabled (connections.provider_disabled) or the provider is unavailable ' +
            '(connections.provider_unavailable)',
        example: DISABLED_EXAMPLE
    })
    public async listInstitutions(): Promise<InstitutionsList> {
        return this.connections.listInstitutions();
    }

    @Post()
    @RequiresRole('editor')
    @HttpCode(HttpStatus.CREATED)
    @Header('Cache-Control', NO_STORE)
    @RateLimit({ key: 'bank-connection-start', limit: START_CONNECTION_ATTEMPTS, windowSeconds: HOUR_SECONDS, identify: perCompany })
    @ApiOperation({
        summary: 'Start a bank connection authorization',
        description:
            'Validates the CPF check digits without storing or logging it, records a connection in `awaiting_authorization`, creates ' +
            'the external authorization bound to the connection id and returns the connection and single-use `authorizationUrl` ' +
            '(or null when no bank redirect is needed). Schedules delayed status checks at 2, 10, 30 and 60 minutes.'
    })
    @ApiZodBody(startConnectionSchema)
    @ApiZodResponse({
        status: 201,
        description: 'Connection created and awaiting authorization',
        schema: connectionAuthorizationResponseSchema,
        example: {
            connection: { ...CONNECTION_EXAMPLE, status: 'awaiting_authorization', accounts: [], lastRun: null },
            authorizationUrl: 'https://bank.example/oauth/authorize?state=example'
        }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'Validation failed or invalid CPF digits (connections.invalid_cpf)',
        example: { type: 'connections.invalid_cpf', title: 'InvalidCpfError', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 403,
        description: 'Only owners and editors can connect a bank (identity.role_forbidden)',
        example: FORBIDDEN_EXAMPLE
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The selected bank institution is not supported (connections.institution_not_found)',
        example: { type: 'connections.institution_not_found', title: 'InstitutionNotFoundError', status: 404 }
    })
    @ApiProblemResponse({
        status: 409,
        description: 'A connection for this bank is already being created (connections.creation_in_progress)',
        example: { type: 'connections.creation_in_progress', title: 'ConnectionCreationInProgressError', status: 409 }
    })
    @ApiProblemResponse({ status: 429, description: 'More than 5 connection starts in 1 hour for the company', example: TOO_MANY_EXAMPLE })
    @ApiProblemResponse({
        status: 503,
        description:
            'Bank connections are disabled (connections.provider_disabled), the selected bank is offline ' +
            '(connections.institution_unavailable) or the provider is temporarily unavailable (connections.provider_unavailable)',
        example: DISABLED_EXAMPLE
    })
    public async start(@Body() body: StartConnectionDto): Promise<ConnectionAuthorizationResult> {
        return this.connections.start(body.connectorId, body.cpf);
    }

    @Post(':id/check')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Check the authorization status of a bank connection',
        description:
            'Reads the true state of the authorization from the bank provider when the connection is still `awaiting_authorization`, ' +
            'updates the connection state and queues the initial synchronization once authorized. Safe to call repeatedly.'
    })
    @ApiParam(CONNECTION_ID_PARAM)
    @ApiZodResponse({
        status: 200,
        description: 'Current bank connection state',
        schema: connectionCheckResponseSchema,
        example: { connection: CONNECTION_EXAMPLE }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid connection id',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 403,
        description: 'Only owners and editors can check a bank connection (identity.role_forbidden)',
        example: FORBIDDEN_EXAMPLE
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The connection does not exist in this company (connections.connection_not_found)',
        example: NOT_FOUND_EXAMPLE
    })
    @ApiProblemResponse({
        status: 503,
        description:
            'Bank connections are disabled (connections.provider_disabled) or the provider is temporarily unavailable ' +
            '(connections.provider_unavailable)',
        example: DISABLED_EXAMPLE
    })
    public async check(@Param() params: ConnectionIdParamsDto): Promise<ConnectionCheckResult> {
        return this.connections.check(params.id);
    }

    @Post(':id/reauthorize')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Renew authorization on an existing bank connection',
        description:
            'Renews consent on the exact same external authorization without creating another one, moves the connection back to ' +
            '`awaiting_authorization`, schedules delayed checks and returns the single-use `authorizationUrl` when a redirect is ' +
            'required. Returns an active connection with valid consent unchanged and `authorizationUrl: null` without calling the provider.'
    })
    @ApiParam(CONNECTION_ID_PARAM)
    @ApiZodResponse({
        status: 200,
        description: 'Reauthorization started on the same connection',
        schema: connectionAuthorizationResponseSchema,
        example: {
            connection: { ...CONNECTION_EXAMPLE, status: 'awaiting_authorization' },
            authorizationUrl: 'https://bank.example/oauth/reauthorize?state=example'
        }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid connection id',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 403,
        description: 'Only owners and editors can reauthorize a bank connection (identity.role_forbidden)',
        example: FORBIDDEN_EXAMPLE
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The connection does not exist in this company (connections.connection_not_found)',
        example: NOT_FOUND_EXAMPLE
    })
    @ApiProblemResponse({
        status: 409,
        description: 'Another authorization for this bank is already in progress (connections.creation_in_progress)',
        example: { type: 'connections.creation_in_progress', title: 'ConnectionCreationInProgressError', status: 409 }
    })
    @ApiProblemResponse({
        status: 422,
        description: 'The bank authorization no longer exists and cannot be renewed (connections.item_not_found)',
        example: { type: 'connections.item_not_found', title: 'ItemNotFoundError', status: 422 }
    })
    @ApiProblemResponse({
        status: 503,
        description:
            'Bank connections are disabled (connections.provider_disabled) or the provider is temporarily unavailable ' +
            '(connections.provider_unavailable)',
        example: DISABLED_EXAMPLE
    })
    public async reauthorize(@Param() params: ConnectionIdParamsDto): Promise<ConnectionAuthorizationResult> {
        return this.connections.reauthorize(params.id);
    }

    @Delete(':id')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Disconnect a bank',
        description:
            'Marks the connection as disconnected, soft deletes it and revokes the external bank authorization (retrying asynchronously ' +
            'if the provider is unavailable). The imported accounts and transactions stay unless `purgeTransactions=true`, which also ' +
            'soft deletes the accounts of the connection and their transactions.'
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
        example: NOT_FOUND_EXAMPLE
    })
    public async disconnect(@Param() params: ConnectionIdParamsDto, @Query() query: PurgeQueryDto): Promise<void> {
        await this.connections.disconnect(params.id, query.purgeTransactions === 'true');
    }
}

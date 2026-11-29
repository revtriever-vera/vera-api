import { Body, Controller, Get, HttpStatus, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { RateLimit, RateLimitSubject } from '../../../../core/throttle/rate-limit.decorator';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { AssetSearchApplication } from '../../application/asset-search.application';
import { OwnAssetApplication, OwnAssetRegistration } from '../../application/own-asset.application';
import {
    AssetItem,
    CreateOwnAssetDto,
    createOwnAssetSchema,
    AssetSearchQueryDto,
    AssetSearchResponse,
    assetItemSchema,
    assetSearchQuerySchema,
    assetSearchResponseSchema
} from '../../validation/catalog.schemas';

const SEARCHES_PER_MINUTE: number = 60;
const REGISTRATIONS_PER_HOUR: number = 30;
const ONE_MINUTE_SECONDS: number = 60;
const ONE_HOUR_SECONDS: number = 3600;

const ITEM_EXAMPLE: AssetItem = {
    id: '0199c3a0-7b1e-7c2a-9d4e-2f6a8b1c3d5e',
    symbol: 'IVVB11',
    name: 'iShares S&P 500 FIC FI Cotas ETF',
    market: 'B3',
    kind: 'etf',
    typeGroup: 'acoes_eua',
    currency: 'BRL',
    suggestedClassKey: 'acoes_eua',
    dollarExposure: true,
    quantityDecimals: 0,
    maturityDate: null,
    sector: null,
    issuerGroupId: null,
    ownedByCompany: false
};

const OWN_ITEM_EXAMPLE: AssetItem = {
    id: '0199c3a0-7b1e-7c2a-9d4e-2f6a8b1c3d6f',
    symbol: 'ZZZT',
    name: 'Teste Corp',
    market: 'US',
    kind: 'stock',
    typeGroup: 'acoes_eua',
    currency: 'USD',
    suggestedClassKey: 'acoes_eua',
    dollarExposure: true,
    quantityDecimals: 6,
    maturityDate: null,
    sector: null,
    issuerGroupId: null,
    ownedByCompany: true
};

@ApiTags('catalog')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('catalog')
export class CatalogController {
    public constructor(
        private readonly search: AssetSearchApplication,
        private readonly ownAssets: OwnAssetApplication
    ) {}

    @Get('assets')
    @RateLimit({
        key: 'catalog-search',
        limit: SEARCHES_PER_MINUTE,
        windowSeconds: ONE_MINUTE_SECONDS,
        identify: (subject: RateLimitSubject): string | null => subject.companyId ?? null
    })
    @ApiOperation({
        summary: 'Search the asset catalog',
        description:
            'Lists active assets by ticker or name, ordered by relevance: exact symbol, symbol prefix, then name similarity. ' +
            'Besides the shared catalog it lists the assets the company registered itself (ownedByCompany), never those of another company. ' +
            'With an empty q it lists the popular assets of the group. Each asset carries the class suggested by its exposure ' +
            '(IVVB11 is acoes_eua), or null when the user must choose. Prices are not part of the catalog.'
    })
    @ApiZodQuery(assetSearchQuerySchema)
    @ApiZodResponse({
        status: 200,
        description: 'Assets ordered by relevance',
        schema: assetSearchResponseSchema,
        example: { data: [ITEM_EXAMPLE] }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid query (zod validation details in meta.errors)',
        example: {
            type: 'validation_failed',
            title: 'ZodValidationException',
            status: 400,
            detail: 'Validation failed.',
            requestId: '0199c3a0-0000-7000-8000-000000000001'
        }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 429,
        description: 'More than 60 searches in a minute for the company',
        example: {
            type: 'core.too_many_attempts',
            title: 'TooManyAttemptsError',
            status: 429,
            detail: 'Too many attempts for this key within the configured window.',
            requestId: '0199c3a0-0000-7000-8000-000000000002'
        }
    })
    public async list(@Query() query: AssetSearchQueryDto): Promise<AssetSearchResponse> {
        return this.search.search(query);
    }

    @Get('assets/:id')
    @ApiOperation({
        summary: 'Get one catalog asset',
        description:
            'Returns the asset by id, including delisted ones, so existing positions keep resolving. ' +
            'An asset registered by another company answers 404, as if it did not exist.'
    })
    @ApiParam({ name: 'id', description: 'Catalog asset id', schema: { type: 'string', format: 'uuid' } })
    @ApiZodResponse({ status: 200, description: 'The asset', schema: assetItemSchema, example: ITEM_EXAMPLE })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The asset does not exist (catalog.asset_not_found)',
        example: {
            type: 'catalog.asset_not_found',
            title: 'AssetNotFoundError',
            status: 404,
            detail: 'The asset does not exist in the catalog.',
            requestId: '0199c3a0-0000-7000-8000-000000000003',
            meta: { assetId: '0199c3a0-7b1e-7c2a-9d4e-2f6a8b1c3d5e' }
        }
    })
    public async get(@Param('id', ParseUUIDPipe) id: string): Promise<AssetItem> {
        return this.search.findById(id);
    }

    @Post('assets')
    @RequiresRole('editor')
    @RateLimit({
        key: 'catalog-own-asset',
        limit: REGISTRATIONS_PER_HOUR,
        windowSeconds: ONE_HOUR_SECONDS,
        identify: (subject: RateLimitSubject): string | null => subject.companyId ?? null
    })
    @ApiOperation({
        summary: 'Register an asset the catalog does not have',
        description:
            'Registers a US stock, ETF or REIT, or a crypto asset, with ticker and name, visible only to this company. The ticker is ' +
            'stored in upper case. When the shared catalog already has an active asset with the same market and ticker the answer is ' +
            '409 with its id in meta.assetId, so the client offers that asset instead. When the company already registered the same ' +
            'market and ticker, the existing asset is returned with 200 and nothing is duplicated. The suggested class follows the kind ' +
            '(stock acoes_eua, reit reits, crypto cripto, etf none). The asset has no provider quote: the price comes from PUT ' +
            '/manual-prices/{assetId}.'
    })
    @ApiZodBody(createOwnAssetSchema)
    @ApiZodResponse({ status: 201, description: 'Asset registered for the company', schema: assetItemSchema, example: OWN_ITEM_EXAMPLE })
    @ApiZodResponse({
        status: 200,
        description: 'The company had already registered this market and ticker; the existing asset',
        schema: assetItemSchema,
        example: OWN_ITEM_EXAMPLE
    })
    @ApiProblemResponse({
        status: 400,
        description:
            'Invalid payload: market other than US or CRYPTO, ticker over 12 characters or outside A-Z, 0-9, "." and "-", kind of another market (zod details in meta.errors)',
        example: {
            type: 'validation_failed',
            title: 'ZodValidationException',
            status: 400,
            detail: 'Validation failed.',
            requestId: '0199c3a0-0000-7000-8000-000000000004'
        }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 403,
        description: 'The member is not an editor of the company (members.forbidden_role)',
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
    })
    @ApiProblemResponse({
        status: 409,
        description: 'The shared catalog already has this market and ticker (catalog.asset_already_in_catalog); meta.assetId is its id',
        example: {
            type: 'catalog.asset_already_in_catalog',
            title: 'OwnAssetInCatalogError',
            status: 409,
            detail: 'The catalog already has an asset with this market and ticker; use it instead of registering one.',
            requestId: '0199c3a0-0000-7000-8000-000000000005',
            meta: { assetId: '0199c3a0-7b1e-7c2a-9d4e-2f6a8b1c3d5e' }
        }
    })
    @ApiProblemResponse({
        status: 429,
        description: 'More than 30 registrations in an hour for the company',
        example: {
            type: 'core.too_many_attempts',
            title: 'TooManyAttemptsError',
            status: 429,
            detail: 'Too many attempts for this key within the configured window.',
            requestId: '0199c3a0-0000-7000-8000-000000000006'
        }
    })
    public async register(@Body() body: CreateOwnAssetDto, @Res({ passthrough: true }) response: Response): Promise<AssetItem> {
        const registration: OwnAssetRegistration = await this.ownAssets.register(body);
        response.status(registration.created ? HttpStatus.CREATED : HttpStatus.OK);
        return registration.asset;
    }
}

import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiParam, ApiParamOptions, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { ManualPriceApplication } from '../../application/manual-price.application';
import { ManualPriceView } from '../../domain/manual-prices.types';
import {
    ManualPriceAssetParamsDto,
    ManualPriceListResponse,
    manualPriceListSchema,
    manualPriceViewSchema,
    SaveManualPriceDto,
    saveManualPriceSchema
} from '../../validation/manual-prices.schemas';

const UNAUTHORIZED: string = 'Missing or invalid access token (identity.unauthorized)';
const FORBIDDEN: string = 'The role of the person does not allow changing the portfolio (members.forbidden_role)';
const ASSET_ID_PARAM: ApiParamOptions = { name: 'assetId', format: 'uuid', description: 'Catalog asset id' };

@ApiTags('positions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('manual-prices')
export class ManualPricesController {
    public constructor(private readonly prices: ManualPriceApplication) {}

    @Get()
    @ApiOperation({
        summary: 'List the prices entered by the account',
        description:
            'Returns the price the account entered for each asset, with its date and whether it is stale. A provider quote that is ' +
            'fresh still wins over these prices in the portfolio, so a price listed here is not always the one in use.'
    })
    @ApiZodResponse({ status: 200, description: 'Prices entered by the account', schema: manualPriceListSchema })
    @ApiProblemResponse({
        status: 401,
        description: UNAUTHORIZED,
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async list(): Promise<ManualPriceListResponse> {
        return { data: [...(await this.prices.list())] };
    }

    @Put(':assetId')
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Enter or replace the price of an asset',
        description:
            'Stores the unit price and its date for the account, replacing the previous one. From then on the portfolio values the ' +
            'asset by this price (valueSource manual) unless a fresh provider quote exists, or the provider quote is stale and older ' +
            'than this price. A price in BRL for an asset in USD is converted by the latest PTAX on or before priceDate and stored in ' +
            'USD; the response carries the conversion. The price belongs to the account only and never feeds the shared quotes.'
    })
    @ApiParam(ASSET_ID_PARAM)
    @ApiZodBody(saveManualPriceSchema)
    @ApiZodResponse({ status: 200, description: 'Price stored', schema: manualPriceViewSchema })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid payload, a future priceDate or one older than 365 days (zod validation details in meta.errors)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: UNAUTHORIZED,
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 403,
        description: FORBIDDEN,
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
    })
    @ApiProblemResponse({
        status: 404,
        description: 'The asset does not exist (catalog.asset_not_found)',
        example: { type: 'catalog.asset_not_found', title: 'AssetNotFoundError', status: 404 }
    })
    @ApiProblemResponse({
        status: 422,
        description:
            'The asset is valued by an official source (manual-price.market_not_supported, Tesouro and CVM funds), the currency is ' +
            'neither the asset currency nor BRL (manual-price.currency_not_supported) or there is no PTAX rate to convert ' +
            '(manual-price.exchange_rate_missing)',
        example: { type: 'manual-price.market_not_supported', title: 'ManualPriceMarketNotSupportedError', status: 422 }
    })
    public async save(@Param() params: ManualPriceAssetParamsDto, @Body() body: SaveManualPriceDto): Promise<ManualPriceView> {
        return this.prices.save(params.assetId, body);
    }

    @Delete(':assetId')
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Remove the price entered for an asset',
        description:
            'Removes the price the account entered. Without a provider quote the asset goes back to "no quote". Removing a price ' +
            'that does not exist also answers 204.'
    })
    @ApiParam(ASSET_ID_PARAM)
    @ApiNoContentResponse({ description: 'Price removed' })
    @ApiProblemResponse({
        status: 401,
        description: UNAUTHORIZED,
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 403,
        description: FORBIDDEN,
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
    })
    public async remove(@Param() params: ManualPriceAssetParamsDto): Promise<void> {
        await this.prices.remove(params.assetId);
    }
}

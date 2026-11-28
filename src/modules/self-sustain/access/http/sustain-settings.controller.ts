import { Body, Controller, HttpCode, HttpStatus, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { SustainSettingsApplication } from '../../application/sustain-settings.application';
import {
    SustainSettings,
    sustainSettingsSchema,
    UpdateSustainSettingsDto,
    updateSustainSettingsSchema
} from '../../validation/sustain-projection.schemas';

@ApiTags('sustain')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('sustain/settings')
export class SustainSettingsController {
    public constructor(private readonly settings: SustainSettingsApplication) {}

    @Patch()
    @RequiresRole('editor')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Save or clear the monthly contribution of the projection',
        description:
            'Owner and Editor. Saves the monthly contribution the account informs, which replaces the detected one in ' +
            'GET /sustain (projection.contribution.source = informed); null clears it and the detected contribution is used again. ' +
            'Stored in the portfolio settings of the account, exported with the account and deleted with it.'
    })
    @ApiZodBody(updateSustainSettingsSchema)
    @ApiZodResponse({ status: 200, description: 'Monthly contribution after the change', schema: sustainSettingsSchema })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid payload (zod validation details in meta.errors)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 403,
        description: 'The role of the person cannot change the account (identity.forbidden)',
        example: { type: 'identity.forbidden', title: 'ForbiddenError', status: 403 }
    })
    @ApiProblemResponse({
        status: 422,
        description: 'Contribution below 0 or above 100000000 (sustain.invalid_contribution)',
        example: {
            type: 'sustain.invalid_contribution',
            title: 'InvalidContributionError',
            status: 422,
            meta: { value: 100000001, max: 100000000 }
        }
    })
    public async update(@Body() body: UpdateSustainSettingsDto): Promise<SustainSettings> {
        return this.settings.update(body.monthlyContributionMinor);
    }
}

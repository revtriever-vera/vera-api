import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { StudyMaterialList, StudyMaterialsApplication } from '../../application/study-materials.application';
import { studyMaterialsResponseSchema } from '../../validation/study.schemas';

@ApiTags('study')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@RequiresRole('viewer')
@Controller('study')
export class StudyController {
    public constructor(private readonly materials: StudyMaterialsApplication) {}

    @Get('materials')
    @ApiOperation({
        summary: 'Study library: public material with a short summary written by Vera',
        description:
            'Every material of the curated library (CVM Portal do Investidor, Banco Central Cidadania Financeira, Tesouro Direto and B3 ' +
            'Bora Investir), in catalog order, with the title and the summary in the account language, the official link, the theme and ' +
            'the account states it explains. Materials of a module turned off for the account (Investments or Spending) are left out. ' +
            'The library is static data shipped with the code: no model call and no account data are involved.'
    })
    @ApiZodResponse({ status: 200, description: 'Study library visible to the account', schema: studyMaterialsResponseSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async listMaterials(): Promise<StudyMaterialList> {
        return this.materials.list();
    }
}

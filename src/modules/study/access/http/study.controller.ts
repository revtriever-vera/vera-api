import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { StudyMaterialList, StudyMaterialsApplication } from '../../application/study-materials.application';
import { StudySuggestionList, StudySuggestionsApplication } from '../../application/study-suggestions.application';
import { studyMaterialsResponseSchema, studySuggestionsResponseSchema } from '../../validation/study.schemas';

@ApiTags('study')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@RequiresRole('viewer')
@Controller('study')
export class StudyController {
    public constructor(
        private readonly materials: StudyMaterialsApplication,
        private readonly suggestions: StudySuggestionsApplication
    ) {}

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

    @Get('suggestions')
    @ApiOperation({
        summary: 'Study material picked by the current state of the account',
        description:
            'Up to 3 materials of the library, each picked by a state the account shows right now (money above the FGC limit, a fixed ' +
            'income title maturing within 12 months, an asset class at 30% or more of net worth, an issuer group at 20% or more, the ' +
            'class furthest from the target portfolio, a spending category 10% or more above its average, savings goal that does not ' +
            'close, a goal behind schedule), with the reason in one sentence in the account language. The states are read when the ' +
            'request arrives, from the same readers the screens use; nothing is stored, scheduled or sent to a language model. A module ' +
            'turned off yields no suggestion, and a state that cannot be read (missing quote, no transactions) is skipped.'
    })
    @ApiZodResponse({ status: 200, description: 'Suggestions for the account, possibly empty', schema: studySuggestionsResponseSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async listSuggestions(): Promise<StudySuggestionList> {
        return this.suggestions.list();
    }
}

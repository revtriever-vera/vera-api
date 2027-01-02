import { Body, Controller, Get, Header, HttpCode, HttpStatus, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse, ProblemDoc } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { GroupTargetsApplication } from '../../application/group-targets.application';
import {
    GroupTargetsReadResponse,
    groupTargetsReadResponseSchema,
    GroupTargetsUndoResponse,
    groupTargetsUndoResponseSchema,
    GroupTargetsWriteResponse,
    groupTargetsWriteResponseSchema,
    SaveGroupTargetsBodyDto,
    saveGroupTargetsBodySchema,
    UndoGroupTargetsBodyDto,
    undoGroupTargetsBodySchema
} from '../../validation/group-targets.schemas';

const INVALID: ProblemDoc = {
    status: 400,
    description: 'Invalid payload (zod validation details in meta.errors)',
    example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
};
const UNAUTHORIZED: ProblemDoc = {
    status: 401,
    description: 'Missing or invalid access token (identity.unauthorized)',
    example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
};
const FORBIDDEN: ProblemDoc = {
    status: 403,
    description: 'An editor or owner is required (members.forbidden_role)',
    example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403 }
};
const MUST_SUM_100: ProblemDoc = {
    status: 422,
    description: 'Group targets do not sum to 10000 basis points (contribution.group_targets_must_sum_100)',
    example: {
        type: 'contribution.group_targets_must_sum_100',
        title: 'GroupTargetsMustSum100Error',
        status: 422,
        meta: { sumBps: 9900 }
    }
};

@ApiTags('portfolio')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('portfolio/group-targets')
export class GroupTargetsController {
    public constructor(private readonly targets: GroupTargetsApplication) {}

    @Get()
    @RequiresRole('viewer')
    @Header('Cache-Control', 'no-store')
    @ApiOperation({
        summary: 'Read the user chosen group split',
        description:
            'Returns the saved target split across the five investment groups. Before the user saves one, chosen is false and targets ' +
            'is null; accounts that edited targets on the legacy allocation screen receive them as suggestedTargets, which never take ' +
            'effect until explicitly saved. Factory defaults are never used.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'Current group split state and optional legacy suggestion',
        schema: groupTargetsReadResponseSchema
    })
    @ApiProblemResponse(UNAUTHORIZED)
    public async read(): Promise<GroupTargetsReadResponse> {
        return this.targets.read();
    }

    @Put()
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Save the user chosen group split',
        description:
            'Stores the target split across the five investment groups in its own record without altering legacy AssetClasses targets. ' +
            'Omitted groups default to 0 and all five must sum to 10000 basis points. Concurrent writes serialize into a single record ' +
            'and return an undo token.'
    })
    @ApiZodBody(saveGroupTargetsBodySchema)
    @ApiZodResponse({ status: 200, description: 'Saved group split and undo identifier', schema: groupTargetsWriteResponseSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    @ApiProblemResponse(MUST_SUM_100)
    public async save(@Body() body: SaveGroupTargetsBodyDto): Promise<GroupTargetsWriteResponse> {
        return this.targets.save(body.targets);
    }

    @Post('undo')
    @HttpCode(HttpStatus.OK)
    @RequiresRole('editor')
    @ApiOperation({
        summary: 'Undo the last group split save',
        description:
            'Reverts the last write identified by changeId, restoring the previous split or clearing the split when undoing the first ' +
            'save. Retrying the same changeId is idempotent; a superseded changeId is skipped without modifying the newer split.'
    })
    @ApiZodBody(undoGroupTargetsBodySchema)
    @ApiZodResponse({ status: 200, description: 'Outcome of the undo and active split afterwards', schema: groupTargetsUndoResponseSchema })
    @ApiProblemResponse(INVALID)
    @ApiProblemResponse(UNAUTHORIZED)
    @ApiProblemResponse(FORBIDDEN)
    public async undo(@Body() body: UndoGroupTargetsBodyDto): Promise<GroupTargetsUndoResponse> {
        return this.targets.undo(body.changeId);
    }
}

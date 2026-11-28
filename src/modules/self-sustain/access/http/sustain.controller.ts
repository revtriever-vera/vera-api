import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { SustainApplication } from '../../application/sustain.application';
import { SustainResponse, sustainResponseSchema } from '../../validation/sustain.schemas';

@ApiTags('sustain')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('sustain')
export class SustainController {
    public constructor(private readonly sustain: SustainApplication) {}

    @Get()
    @ApiOperation({
        summary: 'How much of the expenses the investments already sustain',
        description:
            'Any role. Pure calculation, no language model and no AI usage. Withdrawal rule at rateBps (400 = 4% a year): ' +
            'sustainable.monthlyMinor = net worth × rate ÷ 12 (rounded down); coverage.totalBps = sustainable ÷ average expense × 10000 ' +
            'and coverage.fixedBps = sustainable ÷ average fixed expense × 10000 (both rounded down, above 10000 past 100%); ' +
            'target.totalMinor = average expense × 12 ÷ rate (rounded up, 300 times the monthly expense at 4%); ' +
            'target.remainingMinor = target − net worth, never negative. The net worth is the whole portfolio of every holder, ' +
            'emergency reserve and goal money included (same total as GET /portfolio/overview); holdings without a quote count as zero. ' +
            'The average expense is the one the emergency reserve uses in Goals: last 3 closed months with transactions, in the account ' +
            'time zone; the fixed average uses the same months and the expense categories marked as fixed. A module that is off is left ' +
            'out of the calculation even when it still has data. When the account has no base for the number, state says why and ' +
            'coverage is null; the blocks of the side that exists stay filled. Not cached: it changes with every statement.'
    })
    @ApiZodResponse({ status: 200, description: 'Sustain state and figures of the account', schema: sustainResponseSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async get(): Promise<SustainResponse> {
        return this.sustain.get();
    }
}

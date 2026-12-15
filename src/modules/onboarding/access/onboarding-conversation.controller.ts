import { Body, Controller, Get, HttpCode, HttpStatus, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../core/http/api-zod.decorators';
import { RateLimit } from '../../../core/throttle/rate-limit.decorator';
import { JwtAuthGuard } from '../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../identity/services/roles.guard';
import type { UploadedReport } from '../../investment-import/services/investment-file-intake.service';
import { InvestmentUploadInterceptor } from '../../investment-import/services/investment-upload.interceptor';
import { OnboardingConversationApplication } from '../application/onboarding-conversation.application';
import { scriptActionOf } from '../services/script-action.mapper';
import {
    ConversationActionDto,
    conversationActionBodySchema,
    conversationFileBodySchema,
    ConversationFileDto,
    OnboardingConversationView,
    onboardingConversationSchema
} from '../validation/onboarding-conversation.schemas';
import { FILE_PROBLEMS, fileMultipartBody, ONBOARDING_FILE_LIMIT } from './onboarding-conversation-files.docs';

@ApiTags('onboarding')
@Controller('onboarding/conversation')
@RequiresRole('editor')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class OnboardingConversationController {
    public constructor(private readonly conversation: OnboardingConversationApplication) {}

    @Get()
    @ApiOperation({
        summary: 'The onboarding conversation of the account',
        description:
            'One conversation per account, shared by every editor. The first call opens it with the welcome message and its four ' +
            'buttons; later calls return the same conversation with the whole history. The script never calls a language model.'
    })
    @ApiZodResponse({ status: 200, description: 'The conversation and where the script is', schema: onboardingConversationSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 403,
        description: 'Viewers cannot run the onboarding (members.forbidden_role)',
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403, meta: { required: 'editor' } }
    })
    public async current(): Promise<OnboardingConversationView> {
        return this.conversation.open();
    }

    @Post('actions')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Answer the onboarding conversation',
        description:
            'Sends what a button stands for (its `action`) or a typed text (`TEXT`). The script answers, the modules chosen are saved ' +
            'on the account, and concluding stamps the onboarding as completed. Answers with the whole conversation. ' +
            'Spending: `CREDENTIALS_SAVED` is sent after PUT /spending/connections/credentials answered 200, and `PLUGGY_CONNECTED` after ' +
            'POST /spending/connections/connect-result; both carry no field, the server checks the saved credential and the connections ' +
            'itself, and the credential value never enters the conversation. `CONFIRM_STATEMENT` saves the statement read by the model ' +
            'in the suggested account, or in a new account named after the bank chosen. `GOAL` saves `savingsGoalBps` through the same ' +
            'service as PUT /spending/settings, and `incomeMinor`, when present, as the declared income (mode `declared`); `goalBps: null` ' +
            'without `incomeMinor` saves nothing. `AI_CONSENT` with `allow: true` gives the AI permission of the account (source ' +
            '`onboarding`, same notice version as PUT /ai/consent); the step only appears when the plan allows AI and the account ' +
            'has not given it yet. During sources, AI_CONSENT may also be given before a position preview. CONFIRM_POSITIONS saves the reviewed balances together and goes to target.'
    })
    @ApiZodBody(conversationActionBodySchema)
    @ApiZodResponse({ status: 200, description: 'The conversation after the action', schema: onboardingConversationSchema })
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
        description: 'Viewers cannot run the onboarding (members.forbidden_role)',
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403, meta: { required: 'editor' } }
    })
    @ApiProblemResponse({
        status: 409,
        description: 'The action does not fit the current step (onboarding.action_out_of_step)',
        example: {
            type: 'onboarding.action_out_of_step',
            title: 'OnboardingActionOutOfStepError',
            status: 409,
            meta: { action: 'CONFIRM_IMPORT', step: 'modules', status: 'active' }
        }
    })
    @ApiProblemResponse({
        status: 410,
        description:
            'CONFIRM_IMPORT or CONFIRM_STATEMENT only: the review expired in the instant between the check and the commit (preview.expired, imports.preview_expired); a review already expired is answered in the conversation instead',
        example: { type: 'preview.expired', title: 'PreviewExpiredError', status: 410 }
    })
    @ApiProblemResponse({
        status: 422,
        description:
            'CONFIRM_POSITIONS: import.unresolved_position (zero-based meta.index), positions.limit_reached or allocation.unknown_system_key',
        example: { type: 'import.unresolved_position', status: 422, title: 'UnresolvedPositionError', meta: { index: 0 } }
    })
    public async act(@Body() body: ConversationActionDto): Promise<OnboardingConversationView> {
        return this.conversation.act(scriptActionOf(body));
    }

    @Post('files')
    @HttpCode(HttpStatus.OK)
    @RateLimit(ONBOARDING_FILE_LIMIT)
    @UseInterceptors(InvestmentUploadInterceptor)
    @ApiOperation({
        summary: 'Send a file to the onboarding conversation',
        description:
            'The script decides what to do with the file at the current step. A B3 Excel (Negociação or Movimentação) or an exchange ' +
            'CSV is read directly, without a language model. A bank OFX or CSV at the statement step is read directly and saved at ' +
            'once through the statement import (its preview and its commit), in the account the preview suggests or in a new account ' +
            'named after the bank chosen; the answer says how many transactions were saved and how many are uncategorized. A PDF or ' +
            'image is never sent to the model on the first try: the answer asks for the permission of that file, and the front sends ' +
            'the same file again with modelConsent=true after "Permitir este envio". What the model read comes back as a `review` card ' +
            '("foi isso que eu vi"), kept as a preview for 30 minutes; nothing goes to the portfolio before CONFIRM_IMPORT, and nothing ' +
            'goes to the spending before CONFIRM_STATEMENT. A file of a module that is off is answered with "Ligar Investimentos e ler" ' +
            'or "Ligar Gastos e ler", which sends the same file again with enableModule. The file is discarded as soon as it is read ' +
            'and never stored. A read by the model counts in the monthly AI limit of the account and in the 30 reads per hour, like ' +
            'POST /investment-imports/preview and POST /spending/imports/preview.'
    })
    @ApiConsumes('multipart/form-data')
    @ApiBody({ schema: fileMultipartBody(conversationFileBodySchema) })
    @ApiZodResponse({ status: 200, description: 'The conversation after the file', schema: onboardingConversationSchema })
    @ApiProblemResponse(FILE_PROBLEMS.invalid)
    @ApiProblemResponse(FILE_PROBLEMS.unauthorized)
    @ApiProblemResponse(FILE_PROBLEMS.forbidden)
    @ApiProblemResponse(FILE_PROBLEMS.tooLarge)
    @ApiProblemResponse(FILE_PROBLEMS.throttled)
    @ApiProblemResponse(FILE_PROBLEMS.modelUnavailable)
    public async receive(
        @UploadedFile() file: UploadedReport | undefined,
        @Body() body: ConversationFileDto
    ): Promise<OnboardingConversationView> {
        return this.conversation.receive(file, { modelConsent: body.modelConsent, enableModule: body.enableModule ?? null });
    }
}

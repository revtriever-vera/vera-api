import { applyDecorators, Body, Controller, Header, HttpCode, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse, ProblemDoc } from '../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../core/http/api-zod.decorators';
import { RateLimit } from '../../../core/throttle/rate-limit.decorator';
import { JwtAuthGuard } from '../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../identity/services/roles.guard';
import type { UploadedReport } from '../../investment-import/services/investment-file-intake.service';
import { InvestmentUploadInterceptor } from '../../investment-import/services/investment-upload.interceptor';
import type { PositionPreview } from '../../investment-import/services/position-intake.service';
import { OnboardingConversationApplication } from '../application/onboarding-conversation.application';
import {
    previewResponseSchema,
    PreviewTextDto,
    previewTextSchema,
    PreviewFileDto,
    previewFileSchema
} from '../validation/position-preview.schemas';
import { FILE_PROBLEMS, fileMultipartBody, ONBOARDING_FILE_LIMIT } from './onboarding-conversation-files.docs';

const PROBLEMS: readonly ProblemDoc[] = [
    {
        status: 400,
        description: 'Invalid input (validation_failed) or missing file (file.required)',
        example: { type: 'validation_failed', status: 400, title: 'ZodValidationException' }
    },
    FILE_PROBLEMS.unauthorized,
    {
        status: 402,
        description: 'AI not included (billing.premium_required)',
        example: { type: 'billing.premium_required', status: 402, title: 'PremiumRequiredError' }
    },
    {
        status: 403,
        description: 'Viewer (members.forbidden_role) or account AI consent missing (ai.consent_required)',
        example: { type: 'ai.consent_required', status: 403, title: 'AiConsentRequiredError' }
    },
    {
        status: 409,
        description: 'Requires active sources step and portfolio enabled',
        example: { type: 'onboarding.action_out_of_step', status: 409, title: 'OnboardingActionOutOfStepError' }
    },
    {
        status: 422,
        description: 'model.unreadable, format.too_many_rows, file.unreadable, file.too_many_pages or ai.unsupported_content',
        example: { type: 'model.unreadable', status: 422, title: 'ModelUnreadableError' }
    },
    {
        status: 428,
        description: 'Sending this input to the model requires modelConsent=true',
        example: { type: 'model.confirmation_required', status: 428, title: 'ModelConfirmationRequiredError' }
    },
    {
        status: 429,
        description: 'core.too_many_attempts, ai.repeated_request or usage.cap_reached',
        example: { type: 'usage.cap_reached', status: 429, title: 'CapReachedError' }
    },
    {
        status: 503,
        description: 'billing.feature_disabled, model.unavailable, ai.provider_unavailable or usage.rate_unavailable',
        example: { type: 'model.unavailable', status: 503, title: 'ModelUnavailableError' }
    }
];

function PreviewResponse(): MethodDecorator {
    return applyDecorators(
        HttpCode(200),
        Header('Cache-Control', 'no-store'),
        ApiZodResponse({
            status: 200,
            description: 'Review and correct these balances before CONFIRM_POSITIONS. No positions or conversation messages were saved.',
            schema: previewResponseSchema
        }),
        ...PROBLEMS.map(ApiProblemResponse)
    );
}

@ApiTags('onboarding')
@ApiBearerAuth()
@RequiresRole('editor')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('onboarding/conversation/positions')
export class PositionPreviewController {
    public constructor(private readonly conversation: OnboardingConversationApplication) {}

    @Post('preview')
    @ApiOperation({
        summary: 'Preview current investment balances from a message',
        description:
            'At sources, read one message with account AI consent and separate permission for this submission. Uses the monthly AI allowance and the investment reading limit.'
    })
    @ApiZodBody(previewTextSchema)
    @PreviewResponse()
    public async text(@Body() body: PreviewTextDto): Promise<PositionPreview> {
        return this.conversation.previewPositions(body.text, body.modelConsent === true);
    }

    @Post('preview/file')
    @RateLimit(ONBOARDING_FILE_LIMIT)
    @ApiOperation({
        summary: 'Preview current investment balances from a statement or screenshot',
        description:
            'At sources, read one PDF or image with account AI consent and separate permission for this file. Uses the same limits as text. Discards the file.'
    })
    @ApiConsumes('multipart/form-data')
    @ApiBody({ schema: fileMultipartBody(previewFileSchema, 'Position PDF or image (PNG, JPEG, WEBP or HEIC), up to 10 MB') })
    @ApiProblemResponse(FILE_PROBLEMS.tooLarge)
    @UseInterceptors(InvestmentUploadInterceptor)
    @PreviewResponse()
    public async file(@UploadedFile() file: UploadedReport | undefined, @Body() body: PreviewFileDto): Promise<PositionPreview> {
        return this.conversation.previewPositions(file, body.modelConsent === 'true');
    }
}

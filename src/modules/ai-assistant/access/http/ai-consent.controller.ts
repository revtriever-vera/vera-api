import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { PremiumGuard } from '../../../plans/services/premium.guard';
import { AllowsPausedUsage, RequiresFeature } from '../../../plans/services/requires-feature.decorator';
import { UNIFIED_NOTICE_VERSION, aiNoticeOf } from '../../domain/ai-notice';
import { AiConsentApplication } from '../../application/ai-consent.application';
import { ConsentRequestDto, consentRequestSchema, ConsentView, consentViewSchema } from '../../validation/ai-consent.schemas';

const NO_STORE: string = 'no-store';

const VIEW_EXAMPLE: ConsentView = {
    available: true,
    granted: true,
    needsConsent: false,
    noticeVersion: UNIFIED_NOTICE_VERSION,
    unified: { granted: true, noticeVersion: UNIFIED_NOTICE_VERSION, notice: aiNoticeOf('pt-BR', 'hosted') },
    acceptedNoticeVersion: UNIFIED_NOTICE_VERSION,
    grantedAt: '2026-11-22T12:00:00.000Z',
    source: 'privacy_settings',
    canChange: true
};

const UNAUTHORIZED_EXAMPLE: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const FORBIDDEN_EXAMPLE: Record<string, unknown> = { type: 'identity.forbidden', title: 'ForbiddenError', status: 403 };

@ApiTags('ai')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('ai/consent')
export class AiConsentController {
    public constructor(private readonly consent: AiConsentApplication) {}

    @Get()
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Read the account permission and the notice for this installation',
        description:
            'Returns the notice version for this account. Only the new screen includes unified. Display unified.notice before accepting it. ' +
            'Only owners and editors can change the permission.'
    })
    @ApiZodResponse({ status: 200, description: 'Permission state', schema: consentViewSchema, example: VIEW_EXAMPLE })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    public async get(): Promise<ConsentView> {
        return this.consent.view();
    }

    @Put()
    @RequiresRole('editor')
    @RequiresFeature('ai')
    @AllowsPausedUsage()
    @UseGuards(PremiumGuard)
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Accept the displayed language model notice for this account',
        description:
            'Accepts only the version returned by GET for this account. The original screen uses separate confirmation for uploads. ' +
            'The new screen requires one permission for summaries, files, questions, help and audio. Owner and editor only.'
    })
    @ApiZodBody(consentRequestSchema)
    @ApiZodResponse({ status: 200, description: 'Permission state after the change', schema: consentViewSchema, example: VIEW_EXAMPLE })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid body (zod validation details in meta.errors)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 402,
        description: 'The plan does not include the feature (billing.premium_required)',
        example: { type: 'billing.premium_required', title: 'PremiumRequiredError', status: 402, meta: { feature: 'ai' } }
    })
    @ApiProblemResponse({
        status: 403,
        description: 'Only owner and editor may change it (identity.forbidden)',
        example: FORBIDDEN_EXAMPLE
    })
    @ApiProblemResponse({
        status: 409,
        description: 'The submitted version does not match the active notice (ai.notice_outdated)',
        example: {
            type: 'ai.notice_outdated',
            title: 'AiNoticeOutdatedError',
            status: 409,
            meta: { currentVersion: UNIFIED_NOTICE_VERSION }
        }
    })
    @ApiProblemResponse({
        status: 503,
        description: 'The installation has no model credentials (billing.feature_disabled)',
        example: { type: 'billing.feature_disabled', title: 'FeatureDisabledError', status: 503, meta: { feature: 'ai' } }
    })
    public async accept(@Body() body: ConsentRequestDto): Promise<ConsentView> {
        return this.consent.accept(body);
    }

    @Delete()
    @RequiresRole('editor')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Turn the permission off and delete the stored summaries',
        description:
            'Records the revocation and, in the same transaction, deletes what the registered purge ports return (the stored summaries). ' +
            'The log of model calls stays (cost record, no content). Idempotent. Owner and editor only.'
    })
    @ApiNoContentResponse({ description: 'Turned off' })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 403,
        description: 'Only owner and editor may change it (identity.forbidden)',
        example: FORBIDDEN_EXAMPLE
    })
    public async revoke(): Promise<void> {
        await this.consent.revoke();
    }
}

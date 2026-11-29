import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Param, Patch, Post, Redirect, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { RateLimit } from '../../../../core/throttle/rate-limit.decorator';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { NoticePreferencesApplication } from '../../application/notice-preferences.application';
import { NoticeFeedApplication } from '../../application/notice-feed.application';
import {
    NoticeChannelBody,
    noticeChannelSchema,
    UpdateNoticeChannelDto,
    updateNoticeChannelSchema,
    NoticeGroupSettingView,
    noticeGroupSettingSchema,
    NoticePauseView,
    noticePauseSchema,
    UpdateNoticeGroupDto,
    updateNoticeGroupSchema,
    NoticeFeedSeenView,
    noticeFeedSeenSchema,
    NoticeFeedView,
    noticeFeedSchema,
    NoticePreferencesView,
    NoticeSettingView,
    noticePreferencesSchema,
    noticeSettingSchema,
    UnsubscribeParamsDto,
    UnsubscribeResult,
    unsubscribeResultSchema,
    UpdateNoticePreferenceDto,
    updateNoticePreferenceSchema
} from '../../validation/notices.schemas';

const NO_STORE: string = 'no-store';
const UNSUBSCRIBES_PER_WINDOW: number = 30;
const WINDOW_SECONDS: number = 15 * 60;

const UNAUTHORIZED_EXAMPLE: Record<string, unknown> = { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 };
const INVALID_TOKEN_EXAMPLE: Record<string, unknown> = {
    type: 'notices.invalid_token',
    title: 'InvalidUnsubscribeTokenError',
    status: 404
};
const TOO_MANY_EXAMPLE: Record<string, unknown> = { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 };

@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
    public constructor(
        private readonly preferences: NoticePreferencesApplication,
        private readonly feed: NoticeFeedApplication
    ) {}

    @Get('preferences')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Notice preferences of the signed-in person',
        description:
            'Lists every notice type the platform can send and whether the signed-in person receives it, the same choice grouped in the ' +
            'six notice groups (a group is on when at least one of its types is on; only groups with a registered type are listed) and ' +
            'until when the person paused every notice, and the channel the notices go out by (WhatsApp for a Premium person with a ' +
            'linked number who did not choose e-mail, e-mail otherwise) with the channels the person can choose. Every type is on until ' +
            'the person turns it off. The preference is personal and works for any role, including viewer.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'One entry per notice type, one per notice group and the pause',
        schema: noticePreferencesSchema,
        example: {
            items: [{ type: 'goal_behind', enabled: true }],
            groups: [{ key: 'goals', enabled: true, types: ['goal_behind'] }],
            pausedUntil: null,
            channel: { current: 'whatsapp', options: ['whatsapp', 'email'] }
        }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    public async list(): Promise<NoticePreferencesView> {
        return this.preferences.list();
    }

    @Patch('preferences')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Turn an e-mail notice on or off for the signed-in person',
        description: 'Changes only the signed-in person. Any role, including viewer, can change their own preference.'
    })
    @ApiZodBody(updateNoticePreferenceSchema)
    @ApiZodResponse({
        status: 200,
        description: 'The preference after the change',
        schema: noticeSettingSchema,
        example: { type: 'goal_behind', enabled: false }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'The body is not valid (validation_failed)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 422,
        description: 'The notice type does not exist (notices.unknown_type)',
        example: { type: 'notices.unknown_type', title: 'UnknownNoticeTypeError', status: 422 }
    })
    public async update(@Body() body: UpdateNoticePreferenceDto): Promise<NoticeSettingView> {
        return this.preferences.update(body.type, body.enabled);
    }

    @Patch('groups')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Turn a notice group on or off for the signed-in person',
        description:
            'Writes the same choice for every notice type of the group, for the signed-in person only. ' +
            'Any role, including viewer, can change their own preference.'
    })
    @ApiZodBody(updateNoticeGroupSchema)
    @ApiZodResponse({
        status: 200,
        description: 'The group after the change, with the types it changed',
        schema: noticeGroupSettingSchema,
        example: { key: 'bills', enabled: false, types: ['recurring_due'] }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'The body is not valid (validation_failed)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 422,
        description: 'The group does not exist or has no registered type (notices.unknown_group)',
        example: { type: 'notices.unknown_group', title: 'UnknownNoticeGroupError', status: 422, meta: { group: 'nope' } }
    })
    public async updateGroup(@Body() body: UpdateNoticeGroupDto): Promise<NoticeGroupSettingView> {
        return this.preferences.updateGroup(body.key, body.enabled);
    }

    @Patch('channel')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Choose the channel the notices of the signed-in person go out by',
        description:
            'Switches the notices of the signed-in person between WhatsApp and e-mail. WhatsApp needs a Premium account and a number ' +
            'linked by the person; e-mail is always available. Changes only the signed-in person; any role, including viewer. When ' +
            'Premium ends the number is unlinked and the notices go back to e-mail by themselves.'
    })
    @ApiZodBody(updateNoticeChannelSchema)
    @ApiZodResponse({
        status: 200,
        description: 'The channel after the change and the channels the person can choose',
        schema: noticeChannelSchema,
        example: { current: 'email', options: ['whatsapp', 'email'] }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'The body is not valid (validation_failed)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    @ApiProblemResponse({
        status: 422,
        description: 'WhatsApp was asked without Premium or without a linked number (notices.channel_unavailable)',
        example: { type: 'notices.channel_unavailable', title: 'NoticeChannelUnavailableError', status: 422, meta: { channel: 'whatsapp' } }
    })
    public async chooseChannel(@Body() body: UpdateNoticeChannelDto): Promise<NoticeChannelBody> {
        return this.preferences.chooseChannel(body.channel);
    }

    @Post('pause')
    @HttpCode(HttpStatus.OK)
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Pause every notice of the signed-in person for 7 days',
        description:
            'From now until 7 days later nothing is pushed to the signed-in person: no notice center message, no monthly review and no ' +
            'other notice e-mail. Notices raised meanwhile stay only in the notice list. Calling it again restarts the 7 days. ' +
            'The pause ends by itself; any role, including viewer.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'Until when the notices are paused',
        schema: noticePauseSchema,
        example: { pausedUntil: '2026-12-05T15:00:00.000Z' }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    public async pause(): Promise<NoticePauseView> {
        return this.preferences.pause();
    }

    @Delete('pause')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Undo the pause of the signed-in person',
        description:
            'Notices go out again from the next delivery. Notices raised during the pause stay only in the list. Idempotent; any role, ' +
            'including viewer.'
    })
    @ApiZodResponse({ status: 200, description: 'The pause is off', schema: noticePauseSchema, example: { pausedUntil: null } })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    public async resume(): Promise<NoticePauseView> {
        return this.preferences.resume();
    }

    @Get('feed')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @Header('Cache-Control', NO_STORE)
    @ApiOperation({
        summary: 'Notices of the signed-in person in the last 30 days',
        description:
            'Lists the notices the notice center raised for the signed-in person in the last 30 days, newest first: the line already ' +
            'written in their language, the path in the app it points to, when it was raised, whether it went out in a message and whether ' +
            'the person already marked the list as seen. A notice that did not fit the daily or weekly limit is listed here with sent false.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'The notices and how many were not seen yet',
        schema: noticeFeedSchema,
        example: {
            items: [
                {
                    id: '01936f4e-8d3a-7b2c-9f10-2a4b6c8d0e1f',
                    type: 'recurring_due',
                    text: 'Amanhã vence Netflix: R$ 55,90.',
                    path: '/spending/recurring',
                    createdAt: '2026-11-28T12:00:00.000Z',
                    sent: true,
                    seen: false
                }
            ],
            unseen: 1
        }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    public async listFeed(): Promise<NoticeFeedView> {
        return this.feed.list();
    }

    @Post('feed/seen')
    @HttpCode(HttpStatus.OK)
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Mark every notice of the signed-in person as seen',
        description: 'Marks as seen every notice of the signed-in person that was not seen yet. Idempotent; any role, including viewer.'
    })
    @ApiZodResponse({ status: 200, description: 'How many notices changed', schema: noticeFeedSeenSchema, example: { seen: 2 } })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: UNAUTHORIZED_EXAMPLE
    })
    public async markFeedSeen(): Promise<NoticeFeedSeenView> {
        return this.feed.markSeen();
    }

    @Post('unsubscribe/:token')
    @HttpCode(HttpStatus.OK)
    @RateLimit({
        key: 'notice-unsubscribe',
        limit: UNSUBSCRIBES_PER_WINDOW,
        windowSeconds: WINDOW_SECONDS,
        identify: (subject) => subject.ip
    })
    @ApiParam({ name: 'token', description: 'Opaque unsubscribe token from the e-mail link' })
    @ApiOperation({
        summary: 'Stop an e-mail notice in one click',
        description:
            'Public, no session: the signed token in the link is the proof. Turns off, for the person the link was sent to, every ' +
            'notice type of the group of each type in the link. ' +
            'Idempotent. Mail clients call it with the List-Unsubscribe-Post header; the web page calls it from its confirmation button.'
    })
    @ApiZodResponse({
        status: 200,
        description: 'The notice type the person no longer receives',
        schema: unsubscribeResultSchema,
        example: { type: 'goal_behind' }
    })
    @ApiProblemResponse({ status: 404, description: 'The link is not valid (notices.invalid_token)', example: INVALID_TOKEN_EXAMPLE })
    @ApiProblemResponse({ status: 429, description: 'Too many calls from this IP (core.too_many_attempts)', example: TOO_MANY_EXAMPLE })
    public async unsubscribe(@Param() params: UnsubscribeParamsDto): Promise<UnsubscribeResult> {
        return this.preferences.unsubscribe(params.token);
    }

    @Get('unsubscribe/:token')
    @Redirect()
    @Header('Cache-Control', NO_STORE)
    @RateLimit({
        key: 'notice-unsubscribe-page',
        limit: UNSUBSCRIBES_PER_WINDOW,
        windowSeconds: WINDOW_SECONDS,
        identify: (subject) => subject.ip
    })
    @ApiExcludeEndpoint()
    public confirmation(@Param() params: UnsubscribeParamsDto): { url: string } {
        return { url: this.preferences.confirmationPageOf(params.token) };
    }
}

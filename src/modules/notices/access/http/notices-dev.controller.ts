import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RequiresRole } from '../../../identity/services/requires-role.decorator';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { NoticeFeedApplication } from '../../application/notice-feed.application';
import { DevNoticeDto, DevNoticeResult } from '../../validation/notices.schemas';

@ApiExcludeController()
@Controller('notifications/_dev')
export class NoticesDevController {
    public constructor(private readonly feed: NoticeFeedApplication) {}

    @Post('notices')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('editor')
    public async raise(@Body() body: DevNoticeDto): Promise<DevNoticeResult> {
        return this.feed.raiseTest(body);
    }
}

import { Injectable, OnModuleInit } from '@nestjs/common';
import { NoticeTypeRegistry } from '../../notices/services/notice-type.registry';
import { sustainMilestoneLine } from '../domain/sustain-milestone-line';
import { SUSTAIN_MILESTONE_NOTICE_TYPE, SUSTAIN_MILESTONE_PRIORITY, SUSTAIN_MILESTONE_TEMPLATE } from '../domain/sustain-milestone.types';

@Injectable()
export class SustainMilestoneNoticeRegistrar implements OnModuleInit {
    public constructor(private readonly registry: NoticeTypeRegistry) {}

    public onModuleInit(): void {
        this.registry.register({
            type: SUSTAIN_MILESTONE_NOTICE_TYPE,
            template: SUSTAIN_MILESTONE_TEMPLATE,
            group: 'goals',
            priority: SUSTAIN_MILESTONE_PRIORITY,
            line: sustainMilestoneLine,
            listed: false,
            inAppOnly: true
        });
    }
}

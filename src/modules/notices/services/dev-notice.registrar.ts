import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { noticesConfig } from '../config/notices.config';
import { NoticeData, NoticeLine } from '../domain/notices.types';
import { NOTICES_DAILY_TEMPLATE } from '../templates/notices-daily.templates';
import { NoticeTypeRegistry } from './notice-type.registry';

export const DEV_NOTICE_TYPE: string = 'dev_notice';
const DEV_NOTICE_PRIORITY: number = 5;

export function devNoticeLine(data: NoticeData): NoticeLine {
    return { text: data['text'] ?? '', path: data['path'] ?? '/' };
}

@Injectable()
export class DevNoticeRegistrar implements OnModuleInit {
    public constructor(
        private readonly registry: NoticeTypeRegistry,
        @Inject(noticesConfig.KEY) private readonly config: ConfigType<typeof noticesConfig>
    ) {}

    public onModuleInit(): void {
        if (!this.config.NOTICES_DEV_ROUTES) {
            return;
        }
        this.registry.register({
            type: DEV_NOTICE_TYPE,
            template: NOTICES_DAILY_TEMPLATE,
            group: 'goals',
            priority: DEV_NOTICE_PRIORITY,
            line: devNoticeLine,
            listed: false
        });
    }
}

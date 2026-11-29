import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { UnknownNoticeGroupError } from '../domain/notices.errors';
import { NOTICE_GROUPS, NoticeChannel, NoticeChannelView, NoticeGroup } from '../domain/notices.types';
import { DEV_NOTICE_TYPE } from '../services/dev-notice.registrar';
import { NoticeAudienceService } from '../services/notice-audience.service';
import { NoticeChannelService } from '../services/notice-channel.service';
import { NoticesLogService } from '../services/notices-log.service';
import { NoticeTypeRegistry } from '../services/notice-type.registry';
import { NoticeUnsubscribeService } from '../services/notice-unsubscribe.service';
import { UnsubscribeLinkService, UnsubscribeSubject } from '../services/unsubscribe-link.service';
import {
    NoticeGroupSettingView,
    NoticePauseView,
    NoticePreferencesView,
    NoticeSettingView,
    UnsubscribeResult
} from '../validation/notices.schemas';

const GROUP_KEYS: ReadonlySet<string> = new Set<string>(NOTICE_GROUPS);

function isNoticeGroup(value: string): value is NoticeGroup {
    return GROUP_KEYS.has(value);
}

@Injectable()
export class NoticePreferencesApplication {
    public constructor(
        private readonly types: NoticeTypeRegistry,
        private readonly preferences: NoticePreferenceDomain,
        private readonly audience: NoticeAudienceService,
        private readonly channels: NoticeChannelService,
        private readonly links: UnsubscribeLinkService,
        private readonly unsubscribing: NoticeUnsubscribeService,
        private readonly logs: NoticesLogService,
        private readonly context: AppContext
    ) {}

    public async list(): Promise<NoticePreferencesView> {
        const types: string[] = this.types.types().filter((type: string): boolean => type !== DEV_NOTICE_TYPE);
        const enabled: Map<string, boolean> = await this.preferences.enabledTypesOf(this.userId(), types);
        const pausedUntil: Date | null = await this.audience.pausedUntilOf(this.userId());
        return {
            items: types.map((type: string): NoticeSettingView => ({ type, enabled: enabled.get(type) ?? true })),
            groups: NOTICE_GROUPS.map((group: NoticeGroup): NoticeGroupSettingView => this.groupView(group, enabled)).filter(
                (group: NoticeGroupSettingView): boolean => group.types.length > 0
            ),
            pausedUntil: pausedUntil?.toISOString() ?? null,
            channel: await this.channels.viewOf(this.userId())
        };
    }

    public async chooseChannel(channel: NoticeChannel): Promise<NoticeChannelView> {
        const view: NoticeChannelView = await this.channels.choose(this.userId(), channel);
        this.logs.channelChosen(this.userId(), channel);
        return view;
    }

    public async update(type: string, enabled: boolean): Promise<NoticeSettingView> {
        this.types.require(type);
        await this.preferences.set(this.userId(), type, enabled);
        return { type, enabled };
    }

    public async updateGroup(key: string, enabled: boolean): Promise<NoticeGroupSettingView> {
        const types: string[] = isNoticeGroup(key) ? this.typesOf(key) : [];
        if (types.length === 0) {
            throw new UnknownNoticeGroupError(key);
        }
        for (const type of types) {
            await this.preferences.set(this.userId(), type, enabled);
        }
        this.logs.groupChanged(this.userId(), key, enabled);
        return { key, enabled, types };
    }

    public async pause(): Promise<NoticePauseView> {
        const until: Date = await this.audience.pause(this.userId());
        this.logs.paused(this.userId(), until);
        return { pausedUntil: until.toISOString() };
    }

    public async resume(): Promise<NoticePauseView> {
        await this.audience.resume(this.userId());
        this.logs.resumed(this.userId());
        return { pausedUntil: null };
    }

    public async unsubscribe(token: string): Promise<UnsubscribeResult> {
        const subject: UnsubscribeSubject = this.links.verify(token);
        await this.unsubscribing.unsubscribe(subject.companyId, subject);
        return { type: subject.type };
    }

    public confirmationPageOf(token: string): string {
        this.links.verify(token);
        return this.links.pageUrlOf(token);
    }

    private groupView(group: NoticeGroup, enabled: ReadonlyMap<string, boolean>): NoticeGroupSettingView {
        const types: string[] = this.typesOf(group);
        return { key: group, enabled: types.some((type: string): boolean => enabled.get(type) ?? true), types };
    }

    private typesOf(group: NoticeGroup): string[] {
        return this.types.typesOfGroup(group).filter((type: string): boolean => type !== DEV_NOTICE_TYPE);
    }

    private userId(): string {
        return this.context.get().userId ?? '';
    }
}

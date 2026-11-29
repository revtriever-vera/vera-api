import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { DEV_NOTICE_TYPE } from '../services/dev-notice.registrar';
import { NoticeTypeRegistry } from '../services/notice-type.registry';
import { NoticeUnsubscribeService } from '../services/notice-unsubscribe.service';
import { UnsubscribeLinkService, UnsubscribeSubject } from '../services/unsubscribe-link.service';
import { NoticePreferencesView, NoticeSettingView, UnsubscribeResult } from '../validation/notices.schemas';

@Injectable()
export class NoticePreferencesApplication {
    public constructor(
        private readonly types: NoticeTypeRegistry,
        private readonly preferences: NoticePreferenceDomain,
        private readonly links: UnsubscribeLinkService,
        private readonly unsubscribing: NoticeUnsubscribeService,
        private readonly context: AppContext
    ) {}

    public async list(): Promise<NoticePreferencesView> {
        const types: string[] = this.types.types().filter((type: string): boolean => type !== DEV_NOTICE_TYPE);
        const enabled: Map<string, boolean> = await this.preferences.enabledTypesOf(this.userId(), types);
        return { items: types.map((type: string): NoticeSettingView => ({ type, enabled: enabled.get(type) ?? true })) };
    }

    public async update(type: string, enabled: boolean): Promise<NoticeSettingView> {
        this.types.require(type);
        await this.preferences.set(this.userId(), type, enabled);
        return { type, enabled };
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

    private userId(): string {
        return this.context.get().userId ?? '';
    }
}

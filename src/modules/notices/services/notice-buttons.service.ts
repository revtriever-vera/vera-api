import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { NOTICE_BUTTON_ACTIONS, NoticeButtonAction, NoticeButtonsPort } from '../../whatsapp-chat/services/notice-buttons.port';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { NoticeMessageDomain } from '../domain/notice-message.domain';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { noticeWhatsAppCopyFor, NoticeWhatsAppCopy } from '../domain/notice-whatsapp-copy';
import { MESSAGE_KINDS, NoticeGroup, NoticeMessageRow, NoticeRow } from '../domain/notices.types';
import { NoticesLogService } from './notices-log.service';
import { NoticeTypeRegistry } from './notice-type.registry';

function firstNoticeIdOf(message: NoticeMessageRow): string | null {
    const ids: unknown = message.noticeIds;
    const first: unknown = Array.isArray(ids) ? ids[0] : undefined;
    return typeof first === 'string' ? first : null;
}

@Injectable()
export class NoticeButtonsService extends NoticeButtonsPort {
    public constructor(
        private readonly messages: NoticeMessageDomain,
        private readonly items: NoticeItemDomain,
        private readonly preferences: NoticePreferenceDomain,
        private readonly types: NoticeTypeRegistry,
        private readonly logs: NoticesLogService,
        private readonly context: AppContext
    ) {
        super();
    }

    public async apply(action: NoticeButtonAction, messageId: string, locale: AppLocale): Promise<string> {
        const copy: NoticeWhatsAppCopy = noticeWhatsAppCopyFor(locale);
        const userId: string = this.context.get().userId ?? '';
        const message: NoticeMessageRow | null = await this.messages.byId(messageId);
        if (message?.userId !== userId) {
            return copy.gone;
        }
        if (action === NOTICE_BUTTON_ACTIONS.details) {
            this.logs.buttonTapped(userId, messageId, action, null);
            return message.body;
        }
        const group: NoticeGroup | null = await this.groupOf(message);
        if (group === null) {
            return copy.gone;
        }
        await this.turnOff(userId, group);
        this.logs.buttonTapped(userId, messageId, action, group);
        return copy.stopped(copy.groups[group]);
    }

    private async groupOf(message: NoticeMessageRow): Promise<NoticeGroup | null> {
        if (message.kind === MESSAGE_KINDS.summary) {
            return 'weekly_summary';
        }
        const noticeId: string | null = firstNoticeIdOf(message);
        const notice: NoticeRow | null = noticeId === null ? null : await this.items.byId(noticeId);
        return notice === null || !this.types.has(notice.type) ? null : this.types.require(notice.type).group;
    }

    private async turnOff(userId: string, group: NoticeGroup): Promise<void> {
        for (const type of this.types.typesOfGroup(group)) {
            await this.preferences.set(userId, type, false);
        }
    }
}
